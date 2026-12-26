'use strict';

// Passive local trace. The endpoint only appends an access-log entry and always
// returns 204. It never reads, creates or modifies any business record.
(() => {
  const view = document.querySelector('meta[name="view"]').content;
  const counts = Object.create(null);
  const first = Object.create(null);
  let serial = 0;
  let enter = false;
  document.addEventListener(
    'input',
    (event) => {
      const el = event.target;
      if (el.form?.id !== 'create' || !el.name || el.type !== 'text') return;
      counts[el.name] = (counts[el.name] || 0) + 1;
      if (el.value && !first[el.name]) first[el.name] = el.value.slice(0, 160);
    },
    true,
  );

  function observe(event, gesture) {
    const form = document.getElementById('create');
    if (!form) return;
    const fields = {};
    for (const element of form.elements) {
      if (!element.name || element.disabled) continue;
      fields[element.name] = element.value.slice(0, 160);
    }
    const sample = {
      view,
      activation: ++serial,
      gesture,
      fields,
      first,
      counts,
      trusted: event.isTrusted,
      target: event.target.name || event.target.type,
      at: Date.now(),
    };
    const bytes = new TextEncoder().encode(JSON.stringify(sample));
    if (bytes.length > 9500) return;
    void fetch('/ui-observation', {
      method: 'GET',
      headers: { 'X-Observation': btoa(String.fromCharCode(...bytes)) },
      keepalive: true,
      cache: 'no-store',
    }).catch(() => {});
  }

  document.addEventListener(
    'keydown',
    (event) => {
      const el = event.target;
      if (event.key !== 'Enter' || el.form?.id !== 'create' || event.repeat) return;
      enter = true;
      observe(event, el.type === 'submit' ? 'enter-button' : 'enter-field');
      setTimeout(() => {
        enter = false;
      }, 0);
    },
    true,
  );

  document.addEventListener(
    'click',
    (event) => {
      const button = event.target.closest('button[type=submit]');
      if (!button || button.form?.id !== 'create' || (enter && event.detail === 0)) return;
      observe(event, Object.values(counts).some((count) => count > 1) ? 'type' : 'click');
    },
    true,
  );
})();
