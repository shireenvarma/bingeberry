export const PORTAL_KINDS = [['onboarding','Brand brief'],['content','Deliverable or update']];

export function portalLink(value) {
  try {
    const url=new URL(value);
    return ['http:','https:'].includes(url.protocol)&&!url.username&&!url.password ? url.href : '';
  } catch { return ''; }
}

export function publicationDocument(values) {
  const title=values.title.trim();
  const links=values.links.split(/\r?\n/).map(link=>link.trim()).filter(Boolean);
  if (!title || title.length>160) throw new Error('Use a title of 1 to 160 characters.');
  if (!PORTAL_KINDS.some(([kind])=>kind===values.kind)) throw new Error('Choose a section.');
  if (values.body.length>30000) throw new Error('Keep the update within 30,000 characters.');
  if (links.length>30 || links.some(link=>link.length>2048||!portalLink(link))) throw new Error('Use up to 30 valid http(s) links, one per line, without passwords.');
  return {title,body:values.body,kind:values.kind,links};
}

// Import text only, never owner IDs, private checklists, contacts or resource
// folders. The author reviews this draft and adds specific links before sharing.
export function onboardingSummary(record) {
  if (!record) throw new Error('Save an onboarding brief for this client first.');
  return {
    kind:'onboarding',title:'Welcome and brand direction',links:[],
    body:[['Welcome',record.welcome_message],['Objectives',record.objectives],['Audience',record.audience],
      ['Brand voice',record.tone],['Channels',(record.channels||[]).join(', ')],['Kickoff',record.kickoff_date]]
      .filter(([,value])=>value).map(([label,value])=>`${label}\n${value}`).join('\n\n'),
  };
}
