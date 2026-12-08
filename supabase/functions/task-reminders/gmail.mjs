const gmailScope='https://www.googleapis.com/auth/gmail.send';
const addressPattern=/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i;
const tokenUrl='https://oauth2.googleapis.com/token';
const sendUrl='https://gmail.googleapis.com/gmail/v1/users/me/messages/send';
const encoder=new TextEncoder();
const base64=value=>btoa(Array.from(encoder.encode(value),byte=>String.fromCharCode(byte)).join(''));
const base64url=value=>base64(value).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');

function mailbox(value) {
  const source=String(value||'').trim();
  if(/[\r\n]/.test(source))throw new Error('Invalid email address');
  const named=source.match(/^([^<>]+)\s*<([^<>]+)>$/);
  const email=named?named[2].trim():source;
  if(email.length>254||!addressPattern.test(email))throw new Error('Invalid email address');
  return {email,name:named?.[1].trim()||''};
}

function encodedHeader(value) {
  const cleaned=String(value).replace(/[\u0000-\u001f\u007f]/g,' ').trim();
  const words=[];
  let chunk='',size=0;
  for(const character of cleaned) {
    const bytes=encoder.encode(character).length;
    if(size+bytes>42) {
      words.push(`=?UTF-8?B?${base64(chunk)}?=`);
      chunk='';size=0;
    }
    chunk+=character;size+=bytes;
  }
  if(chunk)words.push(`=?UTF-8?B?${base64(chunk)}?=`);
  return words.join('\r\n ');
}

export function gmailMessage({sender,key,to,reply_to,subject,text,calendar}) {
  if(!/^[a-z0-9._-]{1,100}$/i.test(key)||to.length!==1)throw new Error('Invalid email envelope');
  const recipient=mailbox(to[0]).email;
  const reply=reply_to?mailbox(reply_to).email:null;
  const headers=[
    `From: ${sender.name?encodedHeader(sender.name)+' ':''}<${sender.email}>`,
    `To: <${recipient}>`,
    ...(reply?[`Reply-To: <${reply}>`]:[]),
    `Subject: ${encodedHeader(subject)}`,
    `Message-ID: <${key}@${sender.email.split('@')[1]}>`,
    `Date: ${new Date().toUTCString().replace(/GMT$/,'+0000')}`,
    'MIME-Version: 1.0',
  ];
  const encodeBody=value=>base64(String(value).replace(/\r?\n/g,'\r\n')).match(/.{1,76}/g)?.join('\r\n')||'';
  const plain='Content-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n'+encodeBody(text);
  if(!calendar)return base64url(headers.join('\r\n')+'\r\n'+plain+'\r\n');
  if(!['REQUEST','CANCEL'].includes(calendar.method))throw new Error('Invalid calendar method');
  const boundary=`bingeberry-${key}`;
  headers.push(`Content-Type: multipart/alternative; boundary="${boundary}"`);
  const event=`Content-Type: text/calendar; charset=UTF-8; method=${calendar.method}; name="meeting.ics"\r\n`
    +'Content-Transfer-Encoding: base64\r\nContent-Disposition: inline; filename="meeting.ics"\r\n\r\n'
    +encodeBody(calendar.content);
  return base64url(headers.join('\r\n')+`\r\n\r\n--${boundary}\r\n${plain}\r\n--${boundary}\r\n${event}\r\n--${boundary}--\r\n`);
}

export function createGmailTransport(fetchImpl,from,oauthSecret) {
  let credentials,sender;
  try {
    sender=mailbox(from);
    if(!/^[A-Za-z0-9_-]+$/.test(oauthSecret||''))return null;
    const decoded=atob(oauthSecret.replace(/-/g,'+').replace(/_/g,'/'));
    credentials=JSON.parse(new TextDecoder().decode(Uint8Array.from(decoded,char=>char.charCodeAt(0))));
    if(!credentials.clientId||!credentials.clientSecret||!credentials.refreshToken||
       String(credentials.email).toLowerCase()!==sender.email.toLowerCase())return null;
  } catch {return null;}

  let accessToken,expires=0,refreshing;
  async function refresh() {
    const response=await fetchImpl(tokenUrl,{method:'POST',redirect:'error',
      body:new URLSearchParams({client_id:credentials.clientId,client_secret:credentials.clientSecret,
        refresh_token:credentials.refreshToken,grant_type:'refresh_token'}),signal:AbortSignal.timeout(6000)});
    if(!response.ok)throw new Error(`Gmail authorization failed (${response.status})`);
    const result=await response.json();
    if(!result.access_token||!Number.isFinite(Number(result.expires_in))||
      (result.scope&&!result.scope.split(' ').includes(gmailScope)))throw new Error('Gmail sending permission is missing');
    accessToken=result.access_token;
    expires=Date.now()+Number(result.expires_in)*1000;
    return accessToken;
  }
  function connect() {
    if(accessToken&&Date.now()+60_000<expires)return Promise.resolve(accessToken);
    refreshing??=refresh().finally(()=>{refreshing=null;});
    return refreshing;
  }
  return {
    connect,
    async send(key,email) {
      const raw=gmailMessage({...email,sender,key});
      const submit=token=>fetchImpl(sendUrl,{method:'POST',redirect:'error',
        headers:{authorization:`Bearer ${token}`,'content-type':'application/json'},
        body:JSON.stringify({raw}),signal:AbortSignal.timeout(6000)});
      const token=await connect();
      let response=await submit(token);
      if(response.status===401) {
        if(accessToken===token)expires=0;
        response=await submit(await connect());
      }
      if(!response.ok)throw new Error(`Gmail rejected the email (${response.status})`);
    },
  };
}
