// 首页、指南和更新日志共用访客的主题选择。
(() => {
  const KEY = 'sandglass.site.motif';
  const themes = ['sandglass', 'tide', 'meridian', 'forest'];

  function apply(key) {
    const motif = themes.includes(key) ? key : 'sandglass';
    document.documentElement.dataset.motif = motif;
    document.querySelectorAll('.switch button[data-set]').forEach((button) => {
      button.setAttribute('aria-pressed', String(button.dataset.set === motif));
    });
    window.dispatchEvent(new CustomEvent('sandglass:motif', { detail: motif }));
  }

  document.addEventListener('click', (event) => {
    const button = event.target.closest('.switch button[data-set]');
    if (!button) return;
    apply(button.dataset.set);
    try { localStorage.setItem(KEY, button.dataset.set); } catch { /* 隐私模式 */ }
  });

  let saved;
  try { saved = localStorage.getItem(KEY); } catch { /* 隐私模式 */ }
  apply(saved);
})();
