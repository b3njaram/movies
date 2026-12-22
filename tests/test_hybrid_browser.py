"""Real HTML5 / HLS playback with an isolated generated fixture and mocked API.
Requires frontend npm install, ffmpeg and Playwright Chromium. No external providers."""
import os
from pathlib import Path
import shutil
import socket
import subprocess
import tempfile
import time
from urllib.parse import urlparse
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
FRONT = ROOT / "frontend"

def free_port():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]

def run():
    fixture = Path(tempfile.mkdtemp(prefix="hybrid-fixture-", dir=FRONT / "public"))
    server = None
    try:
        subprocess.run(["ffmpeg","-hide_banner","-loglevel","error","-y",
                        "-f","lavfi","-i","testsrc2=size=320x180:rate=24",
                        "-f","lavfi","-i","sine=frequency=440:sample_rate=48000",
                        "-t","30","-c:v","libx264","-preset","ultrafast","-pix_fmt","yuv420p",
                        "-g","48","-c:a","aac","-movflags","+faststart",str(fixture/"movie.mp4")],check=True)
        subprocess.run(["ffmpeg","-hide_banner","-loglevel","error","-y","-i",str(fixture/"movie.mp4"),
                        "-c","copy","-hls_time","2","-hls_playlist_type","vod","-hls_segment_type","fmp4",
                        str(fixture/"movie.m3u8")],check=True)
        port=free_port()
        base=f"http://127.0.0.1:{port}"
        media=f"{base}/{fixture.name}"
        server=subprocess.Popen([str(FRONT/"node_modules/.bin/vite"),"--host","127.0.0.1","--port",str(port),"--strictPort"],cwd=FRONT,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        from urllib.request import urlopen
        for _ in range(100):
            try:
                # urllib's inherited proxy must not be used for the loopback test.
                with urlopen(base+"/test/hybrid-player.html",timeout=1) as r:
                    if r.status==200:break
            except OSError:time.sleep(.1)
        else:raise RuntimeError("Vite did not start")
        with sync_playwright() as p:
            kwargs={"headless":True,"args":["--no-sandbox","--disable-dev-shm-usage","--autoplay-policy=no-user-gesture-required"]}
            executable=os.environ.get("CHROMIUM_EXECUTABLE")
            if executable:kwargs["executable_path"]=executable
            browser=p.chromium.launch(**kwargs)
            def scenario(name,sources,saved=False,interrupt=False):
                page=browser.new_page()
                calls=[];errors=[]
                page.on("pageerror",lambda e:errors.append(str(e)))
                def mock(route):
                    path=urlparse(route.request.url).path
                    calls.append(path)
                    def send(data):route.fulfill(json=data)
                    if path=="/api/progress/get":send({"positionSeconds":4})
                    elif path=="/api/library/match":send({"item":{"id":1,"fileName":"movie.mp4"} if saved else None})
                    elif path=="/api/library/stream/1":route.fulfill(status=302,headers={"Location":media+"/movie.mp4"})
                    elif path=="/api/sources/http":send({"results":sources,"configured":1,"skipped":[]})
                    elif path=="/api/sources":send({"results":[],"skipped":[],"lang":"en"})
                    elif path=="/api/stream":send({"hash":"a"*40,"fileIndex":1,"fileName":"movie.mp4","contentKey":"movie:12","streamUrl":media+"/movie.mp4","release":{"audio":"AAC"}})
                    elif path=="/api/audiofix/probe":send({"canFix":False,"duration":30})
                    elif path=="/api/subtitles":send({"subtitles":[]})
                    elif path=="/api/skip-markers":send({"markers":{"introStart":None,"introEnd":None,"creditsStart":None}})
                    else:send({})
                page.route("**/api/**",mock)
                page.route("**/missing.m3u8",lambda route:route.fulfill(status=404,body="missing"))
                page.goto(base+"/test/hybrid-player.html")
                page.wait_for_function("() => {const v=document.querySelector('video');return v&&v.currentTime>5&&v.videoWidth>0&&!v.paused}",timeout=30000)
                assert not errors, errors
                if saved:
                    assert "/api/sources/http" not in calls and "/api/stream" not in calls,calls
                elif name=="fallback":
                    assert calls.index("/api/sources/http")<calls.index("/api/stream"),calls
                    assert page.locator("video").evaluate("(v)=>v.currentSrc.endsWith('movie.mp4')")
                else:
                    assert "/api/sources/http" in calls and "/api/stream" not in calls,calls
                if interrupt:
                    before=page.locator("video").evaluate("(v)=>v.currentTime")
                    page.locator("video").evaluate("(v)=>v.dispatchEvent(new Event('error'))")
                    page.wait_for_function("() => {const v=document.querySelector('video');return v&&v.currentSrc.endsWith('movie.mp4')&&v.videoWidth>0&&!v.paused}",timeout=30000)
                    after=page.locator("video").evaluate("(v)=>v.currentTime")
                    assert after>=before-.6,(before,after)
                    assert calls.index("/api/sources/http")<calls.index("/api/stream"),calls
                print(f"PASS {name}: actual decoded video advanced")
                page.close()
            def source(n,url):
                return {"id":"http:"+n,"link":"http:"+n,"kind":"http","format":"hls","contentKey":"movie:12","streamUrl":url,"title":n,"indexer":"Fixture","score":100}
            scenario("saved",[],saved=True)
            scenario("HLS-first",[source("HLS",media+"/movie.m3u8")])
            scenario("fallback",[source("bad",media+"/missing.m3u8")])
            scenario("resume-on-switch",[source("HLS",media+"/movie.m3u8")],interrupt=True)
            browser.close()
    finally:
        if server:server.terminate();server.wait(timeout=10)
        shutil.rmtree(fixture,ignore_errors=True)

if __name__=="__main__":run()
