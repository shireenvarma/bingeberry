import {createHash,randomBytes} from 'node:crypto';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';

const sendScope='https://www.googleapis.com/auth/gmail.send';
const identityScope='https://www.googleapis.com/auth/userinfo.email';

async function authorize(filename,expectedSender) {
  if(!filename||!expectedSender||!/^[a-z0-9._+%-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(expectedSender)) {
    throw new Error('Usage: node scripts/authorize-invitation-gmail.mjs <desktop-client.json> <sender-email>');
  }
  let client;
  try {client=JSON.parse(await readFile(filename,'utf8')).installed;}
  catch {throw new Error('Could not read the downloaded Google OAuth Desktop app JSON.');}
  if(!client?.client_id?.endsWith('.apps.googleusercontent.com')||!client.client_secret) {
    throw new Error('Choose a Google OAuth client with the Desktop app application type.');
  }
  const verifier=randomBytes(32).toString('base64url');
  const state=randomBytes(32).toString('base64url');
  let resolveGrant,rejectGrant;
  const grant=new Promise((resolve,reject)=>{resolveGrant=resolve;rejectGrant=reject;});
  const server=createServer((request,response)=>{
    const url=new URL(request.url,'http://127.0.0.1');
    const headers={'content-type':'text/plain; charset=utf-8','cache-control':'no-store','referrer-policy':'no-referrer'};
    if(request.method!=='GET'||url.pathname!=='/'||url.searchParams.get('state')!==state) {
      response.writeHead(404,headers).end('Waiting for Google authorization.');
      return;
    }
    const code=url.searchParams.get('code');
    if(!code||url.searchParams.has('error')) {
      response.writeHead(400,headers).end('Authorization did not complete. Return to the terminal.');
      rejectGrant(new Error('Google authorization was not granted.'));
      return;
    }
    response.writeHead(200,headers).end('Authorization received. Return to the terminal for the result.');
    resolveGrant(code);
  });
  await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve));
  const redirect=`http://127.0.0.1:${server.address().port}/`;
  const url=new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.search=new URLSearchParams({client_id:client.client_id,redirect_uri:redirect,response_type:'code',
    access_type:'offline',prompt:'consent',scope:`${sendScope} ${identityScope}`,login_hint:expectedSender,state,
    code_challenge:createHash('sha256').update(verifier).digest('base64url'),code_challenge_method:'S256'}).toString();
  console.log(`Open this Google authorization link and choose ${expectedSender}:\n${url.href}`);
  const timeout=setTimeout(()=>rejectGrant(new Error('Google authorization timed out. Run the command again.')),300_000);
  let code;
  try {code=await grant;}
  finally {clearTimeout(timeout);server.close();server.closeAllConnections();}
  const response=await fetch('https://oauth2.googleapis.com/token',{method:'POST',redirect:'error',
    body:new URLSearchParams({client_id:client.client_id,client_secret:client.client_secret,
      code,redirect_uri:redirect,code_verifier:verifier,grant_type:'authorization_code'}),signal:AbortSignal.timeout(15_000)});
  if(!response.ok)throw new Error(`Google could not exchange the authorization (${response.status}).`);
  const token=await response.json();
  if(!token.refresh_token||!token.scope?.split(' ').includes(sendScope)) {
    throw new Error('Google did not grant offline Gmail sending. Authorize the sender with the Gmail send permission.');
  }
  const profile=await fetch('https://www.googleapis.com/oauth2/v2/userinfo',{redirect:'error',
    headers:{authorization:`Bearer ${token.access_token}`},signal:AbortSignal.timeout(15_000)});
  if(!profile.ok)throw new Error('Google could not verify the authorized mailbox address.');
  const {email,verified_email}=await profile.json();
  if(!verified_email||email?.toLowerCase()!==expectedSender.toLowerCase()) {
    throw new Error('Wrong Google account. Authorize the exact sender mailbox.');
  }
  const oauth=Buffer.from(JSON.stringify({email,clientId:client.client_id,clientSecret:client.client_secret,
    refreshToken:token.refresh_token})).toString('base64url');
  const directory=await mkdtemp(join(tmpdir(),'bingeberry-gmail-'));
  const target=join(directory,'worker.env');
  try {
    await writeFile(target,`WORK_INVITES_PROVIDER=gmail\nWORK_INVITES_FROM="BingeBerry <${email}>"\nWORK_INVITES_GMAIL_OAUTH=${oauth}\n`,{mode:0o600,flag:'wx'});
  } catch {
    await rm(directory,{recursive:true,force:true});
    throw new Error('Could not write the temporary Supabase secret file.');
  }
  console.log(`Authorized ${email}. Use this temporary file with supabase secrets set --env-file, then remove it:\n${target}`);
}

authorize(process.argv[2],process.argv[3]).catch(error=>{
  console.error(error.message||'Google authorization failed.');
  process.exitCode=1;
});
