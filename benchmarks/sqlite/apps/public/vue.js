'use strict';
(() => {
  const { createApp, h, onMounted, reactive, ref } = Vue;
  function element(tag, properties, children) {
    if (properties && 'className' in properties) {
      properties.class = properties.className;
      delete properties.className;
    }
    return h(tag, properties, children);
  }
  createApp({
    setup() {
      const values = reactive(initial());
      const rows = ref([]);
      const feedback = ref('');
      onMounted(async () => {
        try {
          rows.value = await refresh();
        } catch {
          feedback.value = config.failure;
        }
      });
      async function save() {
        try {
          const created = await createRecord(values);
          rows.value = mergeRecord(rows.value, created);
          Object.assign(values, initial());
          feedback.value = config.success;
        } catch {
          feedback.value = config.failure;
        }
      }
      return () =>
        view(element, {
          values,
          rows: rows.value,
          feedback: feedback.value,
          save,
          changeEvent: (field) => (field.options ? 'onChange' : 'onInput'),
          change: (key, value) => {
            values[key] = value;
          },
        });
    },
  }).mount('#app');
})();
