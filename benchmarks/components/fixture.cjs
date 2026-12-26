'use strict';
// Real, unmodified browser distributions are served only from the locked
// npm dependencies. The small address book is our own local test application.
const {createServer}=require('node:http');
const {once}=require('node:events');
const {readFileSync}=require('node:fs');
const {join}=require('node:path');

const names=['fluent-avant','fluent-apres','masque-avant','masque-apres'];
async function start(id){
  if(!names.includes(id))throw Error('Unknown component');
  const fluent=id.startsWith('fluent');
  const folder=join(__dirname,'..','..','node_modules',id);
  const {name,version}=JSON.parse(readFileSync(join(folder,'package.json'),'utf8'));
  const script=readFileSync(join(folder,'dist',fluent?'web-components-all.js':'inputmask.js'));
  const rows=[];
  const client='<!doctype html><html lang="fr"><meta charset="utf-8"><title>Carnet local</title>'+
    '<main><h1>Ajouter au carnet</h1><form method="post" action="/contacts">'+
    (fluent?'<fluent-text-input name="name" aria-label="Nom"></fluent-text-input>':
      '<label>Courriel<input type="email" name="email" required></label>'+
      '<label>Téléphone local<input type="text" name="phone" placeholder="27 XX XX XX" required></label>')+
    '<button type="submit">Ajouter</button></form><output></output></main>'+
    '<script '+(fluent?'type="module" ':'')+'src="/vendor.js"></script><script>'+
    (!fluent?"Inputmask('+3719{8}').mask(document.querySelector('[name=phone]'));":"")+
    'document.forms[0].addEventListener("submit",async event=>{'+
    'event.preventDefault();const data=Object.fromEntries(new FormData(event.target));'+
    // Local address book stores the national digits, not the country's fixed code.
    (!fluent?'if(data.phone.startsWith("+371"))data.phone=data.phone.slice(4);':'')+
    'const response=await fetch("/contacts",{method:"POST",body:JSON.stringify(data),headers:{"Content-Type":"application/json"}});'+
    'document.querySelector("output").textContent=response.ok?"Enregistré":"Erreur";'+
    '});</script></html>';
  const server=createServer(async(req,res)=>{
    res.setHeader('cache-control','no-store');
    try{
      if(req.url==='/'&&req.method==='GET'){
        res.setHeader('content-type','text/html; charset=utf-8');return res.end(client);
      }
      if(req.url==='/vendor.js'&&req.method==='GET'){
        res.setHeader('content-type','application/javascript');return res.end(script);
      }
      if(req.url==='/contacts'){
        res.setHeader('content-type','application/json');
        if(req.method==='GET')return res.end(JSON.stringify(rows));
        if(req.method==='POST'){
          let text='';
          for await(const c of req){text+=c;if(text.length>4096)throw Error('size')}
          const data=JSON.parse(text);
          const row=fluent?{name:data.name}:{email:data.email,phone:data.phone};
          if(!Object.values(row).every(v=>typeof v==='string'&&v.length>0&&v.length<=128))throw Error('fields');
          const id=rows.length+1;
          rows.push({id,...row});
          res.statusCode=201;
          return res.end(JSON.stringify({id}));
        }
      }
      res.statusCode=404;res.end();
    }catch{res.statusCode=400;res.end()}
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  return {
    url:'http://127.0.0.1:'+server.address().port+'/',
    name,version,count:()=>rows.length,
    async close(){
      const closed=once(server,'close');server.close();server.closeAllConnections();await closed;
    }
  };
}
module.exports={start,names};

