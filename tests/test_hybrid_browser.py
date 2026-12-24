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
            def scenario(name,sources,saved=False,interrupt=False,web=False,chain=False,tv=False,cache_failure=False):
                if os.environ.get("HYBRID_SCENARIO") and name!=os.environ["HYBRID_SCENARIO"]:return
                page=browser.new_page()
                calls=[];errors=[];stream_links=[]
                saved_position=16 if name in ("native-rewind-persist","web-rewind-persist") else 4
                progress_writes=[]
                reject_rewind=name=="native-rewind-persist"
                page.on("pageerror",lambda e:errors.append(str(e)))
                def mock(route):
                    nonlocal saved_position
                    path=urlparse(route.request.url).path
                    calls.append(path)
                    def send(data):route.fulfill(json=data)
                    if path=="/api/progress/get":send({"positionSeconds":saved_position,"durationSeconds":30})
                    elif path=="/api/progress":
                        data=route.request.post_data_json
                        pos=data["positionSeconds"]
                        progress_writes.append(pos)
                        if reject_rewind and pos<2:
                            route.abort("failed")
                            return
                        saved_position=pos
                        send({"saved":True})
                    elif path=="/api/library/match":send({"item":{"id":1,"fileName":"movie.mp4"} if saved else None})
                    elif path=="/api/library/stream/1":route.fulfill(status=302,headers={"Location":media+"/movie.mp4"})
                    elif path=="/api/sources/http":send({"results":sources,"configured":1,"skipped":[]})
                    elif path=="/api/sources":
                        rows=[{"link":"magnet:?xt=urn:btih:"+"a"*40,"title":"Old collection","episodeMatchRank":1,"seeders":900,"score":9000},{"link":"magnet:?xt=urn:btih:"+"b"*40,"title":"Exact S01E01","episodeMatchRank":3,"seeders":2,"score":1}] if tv or name=="web-save-and-reload" else []
                        send({"results":rows,"skipped":[],"lang":"en"})
                    elif path=="/api/stream":
                        stream_links.append(route.request.post_data_json["link"])
                        send({"hash":"a"*40,"fileIndex":1,"fileName":"movie.mp4","contentKey":"tv:12:s1e1" if tv else "movie:12","streamUrl":media+"/movie.mp4","release":{"audio":"AAC"}})
                    elif path=="/api/downloads/queue":send({"duplicate":False})
                    elif path=="/api/audiofix/probe":send({"canFix":cache_failure,"container":".mkv" if cache_failure else ".mp4","duration":30,"defaultTrack":0})
                    elif path=="/api/library/compatible/1":send({"status":"failed","error":"Cache full"})
                    elif path=="/api/audiofix/stream":route.fulfill(status=302,headers={"Location":media+"/movie.mp4"})
                    elif path=="/api/subtitles":send({"subtitles":[]})
                    elif path=="/api/skip-markers":send({"markers":{"introStart":0 if name=="intro-timeout" else None,"introEnd":29 if name=="intro-timeout" else None,"creditsStart":None}})
                    else:send({})
                page.route("**/api/**",mock)
                page.route("**/missing.m3u8",lambda route:route.fulfill(status=404,body="missing"))
                web_origin=None
                if web:
                    provider=sources[-1 if chain else 0]["providerId"]
                    parsed=urlparse(sources[-1 if chain else 0]["streamUrl"])
                    web_origin=f"{parsed.scheme}://{parsed.netloc}"
                    body="""<!DOCTYPE html><p>Mock authorized web player</p>
                    <script>
                    const protocol=PROTOCOL;
                    let pos=Number(new URL(location.href).searchParams.get('startAt'))||0, active=true;
                    window.addEventListener('message', e=>{
                      const m=e.data;
                      if(m.type==='vidrift:resume')pos=m.currentTime;
                      if(m.type==='SET_TIME'||m.command==='seek'&&m.time!==undefined)pos=m.time;
                      if(m.type==='meinecloud:command'&&m.command==='seek')pos=m.args[0];
                    });
                    function send(){
                      const time=++pos, d={tmdbId:12,mediaType:'movie',currentTime:time,duration:30};
                      let msg;
                      if(protocol==='vidrift')msg={type:'vidrift:progress',...d};
                      else if(protocol==='vidsrc')msg={type:'PLAYER_EVENT',data:{player_info:{tmdb:12,mediaType:'movie'},player_status:'playing',player_progress:time,player_duration:30}};
                      else if(protocol==='devideosrc')msg={type:'meinecloud:timeupdate',data:{currentTime:time,duration:30}};
                      else if(protocol==='vidnest')msg={type:'PLAYER_EVENT',data:{event:'timeupdate',currentTime:time,duration:30}};
                      else msg={type:'PLAYER_EVENT',data:{event:'timeupdate',...d}};
                      parent.postMessage(msg,'*');
                    }
                    setInterval(()=>{if(active)send()},450);
                    </script>""".replace("PROTOCOL",repr(provider))
                    page.route(web_origin+"/**",lambda route:route.fulfill(content_type="text/html",body=body))
                    if name=="web-save-and-reload":
                        page.route(web_origin+"/broken",lambda route:route.abort("namenotresolved"))
                    failed_web=[]
                    if chain:
                        for item in sources[:-1]:
                            u=urlparse(item["streamUrl"])
                            o=f"{u.scheme}://{u.netloc}"
                            pid=item["providerId"]
                            error_message={"type":"vidrift:wont-play","tmdbId":12,"mediaType":"movie"} if pid=="vidrift" else {"type":"PLAYER_EVENT","data":{"event":"error","tmdbId":12,"mediaType":"movie"}}
                            import json
                            html="<script>setTimeout(()=>parent.postMessage("+json.dumps(error_message)+",'*'),400)</script>"
                            def fail(route,origin=o,markup=html):
                                failed_web.append(origin)
                                route.fulfill(content_type="text/html",body=markup)
                            page.route(o+"/**",fail)
                page.goto(base+"/test/hybrid-player.html"+("?tv=1" if tv else ""))
                web_position=None
                if web:
                    iframe=page.locator(f"iframe[title='Mock web video player'][src^='{web_origin}']")
                    iframe.wait_for(timeout=10000)
                    assert iframe.get_attribute("sandbox")=="allow-scripts allow-same-origin"
                    page.get_by_text("External playback is controlled by the provider.",exact=True).wait_for(timeout=15000)
                    assert "/api/stream" not in calls,calls
                    if chain:assert len(failed_web)==len(sources)-1,failed_web
                    frame=next(f for f in page.frames if f.url.startswith(web_origin+"/"))
                    web_position=frame.evaluate("pos")
                    assert web_position>=4,web_position
                    if name=="web-rewind-persist":
                        assert web_position>=16,web_position
                        frame.evaluate("active=false;pos=0;parent.postMessage({type:'vidrift:paused',tmdbId:12,mediaType:'movie',currentTime:0,duration:30},'*')")
                        for _ in range(30):
                            if saved_position==0:break
                            page.wait_for_timeout(100)
                        assert saved_position==0,progress_writes
                        page.reload()
                        iframe.wait_for(timeout=10000)
                        page.get_by_text("External playback is controlled by the provider.",exact=True).wait_for(timeout=15000)
                        frame=next(f for f in page.frames if f.url.startswith(web_origin+"/"))
                        assert frame.evaluate("pos")<10,progress_writes
                        # Explicit restart persists zero even for a player that
                        # cannot emit identity-bearing progress.
                        page.get_by_role("button",name="Start over",exact=True).click()
                        for _ in range(30):
                            if 0 in progress_writes[-2:]:break
                            page.wait_for_timeout(100)
                        assert 0 in progress_writes[-2:],progress_writes
                        assert not errors,errors
                        print("PASS web-rewind-persist: verified rewind and explicit restart saved")
                        page.close()
                        return
                    elif name=="web-save-and-reload":
                        page.get_by_role("button",name="Save to server",exact=True).click()
                        page.get_by_text("Choose a downloadable source to save this title.",exact=False).wait_for()
                        page.get_by_role("complementary",name="Sources").get_by_role("button",name="Save to server",exact=True).first.wait_for(timeout=15000)
                        assert page.get_by_text("Exact S01E01",exact=True).count()==1
                        assert "/api/stream" not in calls
                        page.get_by_role("button",name="Close sources").click()
                        # A provider reload can replace a previously playing,
                        # paused frame with a browser DNS error.
                        frame.evaluate("active=false; parent.postMessage({type:'vidrift:paused',tmdbId:12,mediaType:'movie',currentTime:pos,duration:30},'*'); location.href='/broken'")
                    elif name=="web-error-fallback":
                        frame.evaluate("active=false;parent.postMessage({type:'vidrift:wont-play',tmdbId:12,mediaType:'movie'},'*')")
                    else:
                        page.get_by_role("button",name="Use torrent instead").click()

                page.wait_for_function("() => {const v=document.querySelector('video');return v&&v.currentTime>5&&v.videoWidth>0&&!v.paused}",timeout=30000)
                assert not errors, errors
                if name=="native-rewind-persist":
                    video=page.locator("video")
                    assert video.evaluate("(v)=>v.currentTime")>=16
                    video.evaluate("(v)=>{v.pause();v.currentTime=0}")
                    page.wait_for_function("()=>{const v=document.querySelector('video');return v.paused&&!v.seeking&&v.currentTime<.1}")
                    for _ in range(30):
                        if 0 in progress_writes:break
                        page.wait_for_timeout(100)
                    assert 0 in progress_writes,progress_writes
                    assert saved_position>=16,(saved_position,progress_writes)
                    reject_rewind=False
                    page.reload()
                    page.wait_for_function("()=>{const v=document.querySelector('video');return v&&v.videoWidth>0&&!v.paused&&v.currentTime>.1&&v.currentTime<3}",timeout=15000)
                    assert saved_position<3,progress_writes
                    print("PASS native-rewind-persist: paused seek, rejected write, retry on reload at zero")
                    page.close()
                    return
                if name=="intro-timeout":
                    skip=page.get_by_role("button",name="Skip Intro",exact=False)
                    skip.wait_for(timeout=5000)
                    page.locator("video").evaluate("(v)=>v.pause()")
                    page.wait_for_timeout(2500)
                    assert skip.is_visible(),"Intro button expired while paused"
                    page.locator("video").evaluate("(v)=>v.play()")
                    skip.wait_for(state="hidden",timeout=14000)
                    assert page.locator("video").evaluate("(v)=>v.currentTime")<28
                    page.locator("video").evaluate("(v)=>v.currentTime=0")
                    page.wait_for_timeout(500)
                    assert not skip.is_visible(),"Intro button returned after rewind"
                    print("PASS intro-timeout: ten playing seconds, no reappearance after rewind")
                    page.close()
                    return
                if saved:
                    assert "/api/sources/http" not in calls and "/api/stream" not in calls,calls
                    if cache_failure:assert "/api/library/compatible/1" in calls and "/api/audiofix/stream" in calls,calls
                elif tv:
                    assert calls.index("/api/sources/http")<calls.index("/api/sources")<calls.index("/api/stream"),calls
                    assert stream_links[0]=="magnet:?xt=urn:btih:"+"b"*40,stream_links
                elif name=="fallback" or web:
                    assert calls.index("/api/sources/http")<calls.index("/api/stream"),calls
                    assert page.locator("video").evaluate("(v)=>v.currentSrc.endsWith('movie.mp4')")
                else:
                    assert "/api/sources/http" in calls and "/api/stream" not in calls,calls
                if web:
                    after=page.locator("video").evaluate("(v)=>v.currentTime")
                    if provider in ("devideosrc","vidnest"):
                        # Identity-free events must not overwrite saved resume.
                        assert 5<after<web_position+4,(web_position,after)
                    else:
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
            scenario("native-rewind-persist",[],saved=True)
            scenario("intro-timeout",[],saved=True)
            scenario("saved-cache-failure",[],saved=True,cache_failure=True)
            scenario("tv-resume-ranks-exact-first",[],tv=True)
            scenario("HLS-first",[source("HLS",media+"/movie.m3u8")])
            scenario("fallback",[source("bad",media+"/missing.m3u8")])
            scenario("resume-on-switch",[source("HLS",media+"/movie.m3u8")],interrupt=True)
            mockweb={"kind":"web","format":"embed","providerId":"vidrift","protocol":"vidrift","autoEligible":True,
                     "id":"web:vidrift:movie:12","link":"web:vidrift:movie:12","streamUrl":"https://embed.vidrift.net/embed/movie/12",
                     "contentKey":"movie:12","title":"Mock web","indexer":"Mock web","score":100}
            scenario("web-error-fallback",[mockweb],web=True)
            scenario("web-rewind-persist",[mockweb],web=True)
            scenario("web-save-and-reload",[mockweb],web=True)
            scenario("web-manual-fallback",[mockweb],web=True)
            for provider,origin in [
                ("vidlove","https://player.vidlove.cc"),("vidsrc","https://vidsrc.sh"),
                ("vidfast","https://player.vidfast.vc"),("vidnest","https://vidnest.fun"),
                ("devideosrc","https://devideosrc.co")]:
                row={**mockweb,"providerId":provider,"protocol":provider,"id":"web:"+provider+":movie:12",
                     "link":"web:"+provider+":movie:12","streamUrl":origin+"/movie/12"}
                scenario("automatic-"+provider,[row],web=True)
            chain=[mockweb]
            for provider,origin in [("vidlove","https://player.vidlove.cc"),("vidfast","https://player.vidfast.vc"),("vidsrc","https://vidsrc.sh")]:
                chain.append({**mockweb,"providerId":provider,"protocol":provider,"id":"web:"+provider+":movie:12",
                     "link":"web:"+provider+":movie:12","streamUrl":origin+"/movie/12","score":100-len(chain)})
            scenario("automatic-chain-fourth-provider",chain,web=True,chain=True)
            browser.close()
    finally:
        if server:server.terminate();server.wait(timeout=10)
        shutil.rmtree(fixture,ignore_errors=True)

if __name__=="__main__":run()
