export const CHECKLIST = [
  ['brief_received','Brand brief received'], ['assets_received','Brand assets collected'],
  ['access_confirmed','Required account access confirmed'], ['kickoff_done','Kickoff completed'],
];
export const CHANNELS = ['Instagram','Facebook','LinkedIn','YouTube','TikTok','Other'];
export const STATUSES = [['not_started','Not started'],['in_progress','In progress'],['ready','Ready']];
export const RESOURCE_KINDS = [['folder','Asset folder'],['logo','Logo'],['guidelines','Guidelines'],['reference','Reference'],['other','Other']];

export function emptyOnboarding() {
  return {welcome_message:'',objectives:'',audience:'',tone:'',channels:[],owner_id:'',kickoff_date:'',checklist:{},status:'not_started',revision:0,resources:[]};
}

export function resourceUrl(value) {
  try { const url = new URL(value);return ['http:','https:'].includes(url.protocol) && !url.username && !url.password ? url.href : ''; }
  catch { return ''; }
}

export function readiness(document, client) {
  return [
    [Boolean(client.contact?.trim() && client.email?.trim()),'Add the main contact and email in client details'],
    [Boolean(document.owner_id),'Assign an onboarding owner'],
    [Boolean(document.objectives.trim()),'Describe the objectives'],
    [Boolean(document.audience.trim()),'Describe the target audience'],
    [Boolean(document.resources.length || resourceUrl(client.drive)),'Add a brand asset or reference link'],
    ...CHECKLIST.map(([id,label]) => [document.checklist[id] === true,label]),
  ];
}

export function validateOnboarding(document, client) {
  for (const [key,limit] of [['welcome_message',5000],['objectives',10000],['audience',10000],['tone',5000]]) {
    if (typeof document[key] !== 'string' || document[key].length>limit) throw new Error(`${key.replaceAll('_',' ')} must be at most ${limit} characters.`);
  }
  if (!STATUSES.some(([value]) => value === document.status)) throw new Error('Choose a valid onboarding status.');
  if (document.channels.some(value => !CHANNELS.includes(value))) throw new Error('Choose a valid channel.');
  if (document.resources.length>50) throw new Error('Use at most 50 resource links.');
  document.resources.forEach(resource => {
    if (!resource.label.trim() || resource.label.trim().length>120 || !resourceUrl(resource.url) || resource.url.length>2048
      || !RESOURCE_KINDS.some(([value]) => value === resource.kind)) throw new Error('Every resource needs a label, a valid http(s) link, and a type.');
  });
  const missing=readiness(document,client).filter(([complete]) => !complete).map(([,label]) => label);
  if (document.status==='ready' && missing.length) throw new Error(`Before marking ready: ${missing.join('; ')}.`);
}
