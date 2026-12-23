// Aplica el tema antes de pintar para evitar el destello claro/oscuro.
(function () {
  var t = null;
  try { t = localStorage.getItem('franx-theme'); } catch (e) {}
  if (t !== 'light' && t !== 'dark') t = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  document.documentElement.classList.add('th-' + t);
})();
