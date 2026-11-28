/** Runs in the document head before paint. Cookies make subsequent SSR agree with the UI. */
export const preferencesBootstrapScript = `
(function () {
  var root = document.documentElement;
  try {
    var match = document.cookie.match(/(?:^|; )site-theme=(dark|light)(?:;|$)/);
    var saved = match ? match[1] : window.localStorage.getItem('site-theme');
    if (saved === 'dark' || saved === 'light') {
      root.dataset.theme = saved;
      if (!match) document.cookie = 'site-theme=' + saved + '; Path=/; Max-Age=31536000; SameSite=Lax' + (location.protocol === 'https:' ? '; Secure' : '');
    }
  } catch (error) {}
})();
`;
