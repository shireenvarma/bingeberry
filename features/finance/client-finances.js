const fields = ['fee', 'paper_fee', 'actual_fee'];

export function createClientFinanceEditor({root,getContext,isProject,onSave}) {
  let draft = null;
  const form = () => root.querySelector('form');
  const findClient = id => getContext()?.clients.find(client => client.id === id);

  function selectClient(id) {
    const ctx = getContext();
    const client = findClient(id);
    draft = client && ctx.entries.get(id) ? {id, expected:ctx.entries.get(id), userId:ctx.userId} : null;
    const elements = form().elements;
    root.querySelector('[data-finance-fee-label]').textContent = client && isProject(client)
      ? 'Project Fee (\u20b9)' : 'Monthly Retainer Fee (\u20b9)';
    for (const key of fields) {
      elements[key].value = draft?.expected[key] ?? '';
      elements[key].disabled = !draft;
    }
    elements.save.disabled = !draft;
    root.querySelector('[role="status"]').textContent = draft ? '' : 'No client finances loaded. Add a client or refresh the workspace.';
  }

  root.addEventListener('change',event=>{
    if (event.target.name === 'client') selectClient(event.target.value);
  });
  root.addEventListener('submit',async event=>{
    event.preventDefault();
    const current = draft;
    const elements = form().elements;
    if (!current || current.userId !== getContext()?.userId || elements.save.disabled) return;
    const amounts = Object.fromEntries(fields.map(key=>[key,elements[key].value]));
    const status = root.querySelector('[role="status"]');
    for (const key of [...fields,'client','save']) elements[key].disabled = true;
    status.textContent = 'Saving...';
    try {
      await onSave(current.id, current.expected, amounts);
    } catch (error) {
      if (current.userId === getContext()?.userId) status.textContent = error.message || 'Unable to save client finances.';
    } finally {
      if (current === draft) for (const key of [...fields,'client','save']) elements[key].disabled = false;
    }
  });

  return {
    open() {
      const ctx = getContext();
      if (!ctx) return false;
      const select = form().elements.client;
      const selected = findClient(select.value)?.id;
      select.replaceChildren(...ctx.clients.map(({id,name})=>{
        const option = root.ownerDocument.createElement('option');
        option.value = id;
        option.textContent = name;
        return option;
      }));
      if (selected) select.value = selected;
      select.disabled = !select.options.length;
      selectClient(select.value);
      return true;
    },
    reset() {
      draft = null;
      form().reset();
      form().elements.client.replaceChildren();
      root.classList.remove('open');
    },
  };
}
