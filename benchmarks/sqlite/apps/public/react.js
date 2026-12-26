'use strict';
(() => {
  const { createElement: h, useEffect, useState } = React;

  function Register() {
    const [values, setValues] = useState(initial);
    const [rows, setRows] = useState([]);
    const [feedback, setFeedback] = useState('');
    useEffect(() => {
      let open = true;
      refresh()
        .then((records) => {
          if (open) setRows(records);
        })
        .catch(() => {
          if (open) setFeedback(config.failure);
        });
      return () => {
        open = false;
      };
    }, []);

    async function save() {
      try {
        const created = await createRecord(values);
        setRows((previous) => mergeRecord(previous, created));
        setValues(initial());
        setFeedback(config.success);
      } catch {
        setFeedback(config.failure);
      }
    }
    return h(
      React.Fragment,
      null,
      view(h, {
        values,
        rows,
        feedback,
        save,
        changeEvent: () => 'onChange',
        change: (key, value) => setValues((previous) => ({ ...previous, [key]: value })),
      }),
    );
  }

  ReactDOM.createRoot(document.getElementById('app')).render(h(Register));
})();
