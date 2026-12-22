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
            def scenario(name,sources,saved=False,interrupt=False,web=False):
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
                if web:
                    page.route("https://embed.vidrift.net/**",lambda route:route.fulfill(
                        content_type="text/html",body="""<!DOCTYPE html><p>Mock authorized web player</p>
                        <script>
                        let pos=0, active=true;
                        window.addEventListener('message', e=>{
                          if(e.data.type==='vidrift:resume')pos=e.data.currentTime;
                        });
                        setInterval(()=>{if(active)parent.postMessage({
                          type:'vidrift:progress',tmdbId:12,mediaType:'movie',currentTime:++pos,duration:30
                        },'*')},450);
                        </script>"""))
                page.goto(base+"/test/hybrid-player.html")
                web_position=None
                if web:
                    iframe=page.locator("iframe[title='Mock web video player']")
                    iframe.wait_for(timeout=10000)
                    assert iframe.get_attribute("sandbox")=="allow-scripts allow-same-origin"
                    page.get_by_text("External playback is controlled by the provider.",exact=True).wait_for(timeout=15000)
                    assert "/api/stream" not in calls,calls
                    frame=next(f for f in page.frames if f.url.startswith("https://embed.vidrift.net/"))
                    web_position=frame.evaluate("pos")
                    assert web_position>=4,web_position
                    if name=="web-error-fallback":
                        frame.evaluate("active=false;parent.postMessage({type:'vidrift:wont-play',tmdbId:12,mediaType:'movie'},'*')")
                    else:
                        page.get_by_role("button",name="Use torrent instead").click()

                page.wait_for_function("() => {const v=document.querySelector('video');return v&&v.currentTime>5&&v.videoWidth>0&&!v.paused}",timeout=30000)
                assert not errors, errors
                if saved:
                    assert "/api/sources/http" not in calls and "/api/stream" not in calls,calls
                elif name=="fallback" or web:
                    assert calls.index("/api/sources/http")<calls.index("/api/stream"),calls
                    assert page.locator("video").evaluate("(v)=>v.currentSrc.endsWith('movie.mp4')")
                else:
                    assert "/api/sources/http" in calls and "/api/stream" not in calls,calls
                if web:
                    after=page.locator("video").evaluate("(v)=>v.currentTime")
                    assert after>=web_position-1.5,(web_position,after)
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
            mockweb={"kind":"web","format":"embed","providerId":"vidrift","protocol":"vidrift","autoEligible":True,
                     "id":"web:vidrift:movie:12","link":"web:vidrift:movie:12","streamUrl":"https://embed.vidrift.net/embed/movie/12",
                     "contentKey":"movie:12","title":"Mock web","indexer":"Mock web","score":100}
            scenario("web-error-fallback",[mockweb],web=True)
            scenario("web-manual-fallback",[mockweb],web=True)
            browser.close()
    finally:
        if server:server.terminate();server.wait(timeout=10)
        shutil.rmtree(fixture,ignore_errors=True)

if __name__=="__main__":run()
