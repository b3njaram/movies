"""Actual source picker UI with a local mock indexer and persistent exclusions."""
import os, subprocess, time
from pathlib import Path
from urllib.request import urlopen
from playwright.sync_api import sync_playwright
from test_hybrid_browser import free_port
ROOT=Path(__file__).resolve().parents[1]
FRONT=ROOT/"frontend"

def run():
    port=free_port();base=f"http://127.0.0.1:{port}"
    server=subprocess.Popen([str(FRONT/"node_modules/.bin/vite"),"--host","127.0.0.1","--port",str(port),"--strictPort"],cwd=FRONT,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    try:
        for _ in range(100):
            try:
                with urlopen(base+"/test/exclusion-picker.html",timeout=1):break
            except OSError:time.sleep(.1)
        else:raise RuntimeError("Vite did not start")
        with sync_playwright() as p:
            opts={"headless":True,"args":["--no-sandbox","--disable-dev-shm-usage"]}
            if os.environ.get("CHROMIUM_EXECUTABLE"):opts["executable_path"]=os.environ["CHROMIUM_EXECUTABLE"]
            browser=p.chromium.launch(**opts);page=browser.new_page()
            errors=[];page.on("pageerror",lambda e:errors.append(str(e)))
            hash_="a"*40
            row={"id":hash_,"title":"Fixture exact episode","link":"magnet:?xt=urn:btih:"+hash_,"exclusionKey":"btih:"+hash_,"seeders":5,"size":"1 GB","score":10,"quality":"1080p"}
            items=[]
            def mock(route):
                from urllib.parse import urlparse
                path=urlparse(route.request.url).path
                if path=="/api/sources/http":route.fulfill(json={"results":[],"configured":0})
                elif path=="/api/sources":route.fulfill(json={"results":[] if items else [row],"lang":"en"})
                elif path.startswith("/api/source-exclusions"):
                    if route.request.method=="POST":
                        assert route.request.post_data_json["exclusionKey"]==row["exclusionKey"]
                        items[:]=[{"key":row["exclusionKey"],"title":row["title"]}]
                    elif route.request.method=="DELETE":items.clear()
                    route.fulfill(json={"items":items})
                else:route.fulfill(json={})
            page.route("**/api/**",mock)
            page.goto(base+"/test/exclusion-picker.html")
            button=page.get_by_role("button",name="Exclude source",exact=True);button.wait_for();button.click()
            button.wait_for(state="hidden")
            page.get_by_text("Excluded torrents (1)",exact=True).wait_for()
            page.reload()
            page.get_by_text("Excluded torrents (1)",exact=True).wait_for()
            assert button.count()==0
            page.get_by_text("Excluded torrents (1)",exact=True).click()
            page.get_by_role("button",name="Restore",exact=True).click()
            button.wait_for()
            assert not errors,errors
            print("PASS source exclusion removes scanner result, persists across reload, restores source")
            browser.close()
    finally:server.terminate();server.wait(timeout=10)
if __name__=="__main__":run()
