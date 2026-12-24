import { createServer, type IncomingMessage, type ServerResponse } from "node:http";

export interface ServiceInfo { name:string; version:string }
export type OptionalHandler=(req:IncomingMessage,res:ServerResponse)=>Promise<boolean>;
export function createServiceServer(info:ServiceInfo, handler?:OptionalHandler) {
  return createServer({requestTimeout:15000,headersTimeout:10000,maxHeaderSize:16384},(req,res)=>{
    const run=async()=>{
      if(req.method==="GET"&&req.url==="/health"){
        res.writeHead(200,{"content-type":"application/json; charset=utf-8"});
        res.end(JSON.stringify({status:"ok",service:info.name,version:info.version}));
        return;
      }
      if(handler&&await handler(req,res))return;
      res.writeHead(404,{"content-type":"application/json; charset=utf-8"});
      res.end(JSON.stringify({error:"NOT_FOUND"}));
    };
    void run().catch(()=>{
      if(!res.headersSent&&!res.destroyed){res.writeHead(503,{"content-type":"application/json; charset=utf-8","connection":"close"});res.end(JSON.stringify({error:"UNAVAILABLE"}));}
      else res.destroy();
    });
  });
}
