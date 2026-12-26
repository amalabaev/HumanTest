'use strict';
(() => {
  const form = document.getElementById('create');
  const feedback = document.querySelector('[role=status]');
  const table = document.querySelector('tbody');
  let varietyLabel;

  function renderRow(data) {
    const tr = document.createElement('tr');
    const name = tr.insertCell();
    const link = document.createElement('a');
    link.href = config.path + '/' + data.id;
    link.textContent = data.plant;
    name.append(link);
    tr.insertCell().textContent = data.variety;
    return tr;
  }
  refresh()
    .then((rows) => table.replaceChildren(...rows.map(renderRow)))
    .catch(() => {
      feedback.textContent = config.failure;
    });

  form.elements.variety.addEventListener('input', (event) => {
    varietyLabel ||= event.target.value;
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(form));
    values.variety = varietyLabel || values.variety;
    try {
      const row = await createRecord(values);
      table.prepend(renderRow(row));
      form.reset();
      varietyLabel = '';
      feedback.textContent = config.success;
    } catch {
      feedback.textContent = config.failure;
    }
  });
})();
