import {test} from "node:test";
import assert from "node:assert/strict";
import {EventEmitter} from "node:events";
import {createRequire} from "node:module";
import {mkdtempSync,rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
const {visibleBounds,installPanelWindows}=createRequire(import.meta.url)("../desktop/panel-windows.cjs");

test("saved panel bounds stay visible after monitor removal and preserve negative screen coordinates",()=>{
  const defaults={width:480,height:840};
  assert.deepEqual(visibleBounds({x:3000,y:-500,width:900,height:2000},{x:0,y:25,width:800,height:600},defaults),{x:0,y:25,width:800,height:600});
  assert.deepEqual(visibleBounds({x:-1800,y:100,width:480,height:700},{x:-1920,y:0,width:1920,height:1080},defaults),{x:-1800,y:100,width:480,height:700});
  assert.deepEqual(visibleBounds({x:NaN,y:0,width:Infinity,height:700},{x:0,y:0,width:800,height:900},defaults),{x:40,y:40,width:480,height:840});
});

test("only the registered main frame can enable the two fixed blank panel windows",{skip:process.platform!=="darwin"},()=>{
  const directory=mkdtempSync(join(tmpdir(),"lumen-panel-policy-"));
  try{
    let configureMode: (event:unknown,value:unknown)=>boolean=()=>false;
    const display={id:1,workArea:{x:0,y:0,width:1440,height:900}};
    const configure=installPanelWindows({directory,ipcMain:{handle:(_name:string,handler:typeof configureMode)=>{configureMode=handler;}},screen:{getAllDisplays:()=>[display],getDisplayMatching:()=>display},shell:{}});
    const frame={url:"http://127.0.0.1:43119/"};
    const contents=Object.assign(new EventEmitter(),{id:42,mainFrame:frame});
    const owner=Object.assign(new EventEmitter(),{webContents:contents,getBounds:()=>display.workArea});
    const open=configure(owner),event={sender:contents,senderFrame:frame};
    const request={url:"about:blank",frameName:"lumen-assistant"};
    assert.equal(open(request),undefined);
    assert.equal(configureMode({...event,senderFrame:{url:frame.url}},true),false);
    assert.equal(configureMode({...event,sender:{id:99}},true),false);
    assert.equal(configureMode(event,"true"),false);
    assert.equal(configureMode(event,true),true);
    assert.equal(open(request).action,"allow");
    assert.equal(open({...request,frameName:"lumen-explanation"}).action,"allow");
    assert.equal(open({...request,frameName:"untrusted"}),undefined);
    assert.equal(open({...request,url:"https://example.com"}),undefined);
    const prefs=open(request).overrideBrowserWindowOptions.webPreferences;
    assert.equal(prefs.sandbox,true);assert.equal(prefs.contextIsolation,true);assert.equal(prefs.nodeIntegration,false);
    assert.equal(configureMode(event,false),false);assert.equal(open(request),undefined);
    configureMode(event,true);contents.emit("did-start-navigation",null,frame.url,false,true);
    assert.equal(open(request),undefined);
    owner.emit("closed");assert.equal(configureMode(event,true),false);
  }finally{rmSync(directory,{recursive:true,force:true});}
});
