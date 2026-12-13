import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

test("stdio bridge exposes same manual & tools; no extra HTTP server", async t=>{
  const meta={
    manual:"Synthetic QA core manual: read revision before updating settings.",
    plugins:["trend","momentum","reversion","volatility"].map(id=>({id})),
  };
  const snapshot={revision:42,visual:{eye:"owl"},prediction:{UP:0.5,FLAT:0.3,DOWN:0.2}};
  const requests=[];
  const routes=new Map([["/api/meta",meta],["/api/state",snapshot]]);
  const core=createServer((req,res)=>{
    requests.push([req.method,req.url]);
    const payload=req.method==="GET" && routes.get(req.url);
    res.writeHead(payload ? 200 : 404,{"Content-Type":"application/json"});
    res.end(JSON.stringify(payload || {error:"Unexpected synthetic core request"}));
  });
  t.after(()=>new Promise(resolve=>{
    core.close(resolve);
    core.closeAllConnections();
  }));
  const listening=once(core,"listening");
  core.listen(0,"127.0.0.1");
  await listening;

  const client=new Client({name:"creature-stdio-test",version:"0.1.0"});
  const transport=new StdioClientTransport({
    command:process.execPath,
    args:["--import",fileURLToPath(new URL("./stdio-synthetic-core-preload.mjs",import.meta.url)),
      fileURLToPath(new URL("../stdio.mjs",import.meta.url))],
    env:{CREATURE_TEST_CORE_PORT:String(core.address().port)},
  });
  try{
    await client.connect(transport);
    const tools=await client.listTools();
    const names=tools.tools.map(t=>t.name);
    for(const name of ["get_creature_manual","get_creature_state",
                       "list_analysis_plugins","run_challenge_comparison"]){
      assert.ok(names.includes(name),name);
    }
    const manual=await client.callTool({name:"get_creature_manual",arguments:{}});
    assert.ok(!manual.isError,JSON.stringify(manual.content));
    assert.ok(manual.structuredContent.meta.manual.includes("revision"));
    assert.equal(manual.structuredContent.meta.plugins.length,4);
    assert.deepEqual(manual.structuredContent.meta,meta);
    const state=await client.callTool({name:"get_creature_state",arguments:{}});
    assert.ok(!state.isError,JSON.stringify(state.content));
    assert.equal(typeof state.structuredContent.state.revision,"number");
    assert.deepEqual(state.structuredContent.state,snapshot);
    assert.deepEqual(requests,[["GET","/api/meta"],["GET","/api/state"]]);
  }finally{
    await transport.close();
  }
});
