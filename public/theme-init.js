(function () {
  try {
    var t = localStorage.getItem('employ_theme') || 'dark';
    document.documentElement.setAttribute('data-theme', t);
    document.documentElement.setAttribute('lang', localStorage.getItem('employ_ui_lang') === 'hi' ? 'hi' : 'en');
  } catch (e) {}
})();
