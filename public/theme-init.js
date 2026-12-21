// LOCY — this app was made by Abalayla (Ammar)
try {
  var mode = localStorage.getItem('lucy-mode') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
  document.documentElement.setAttribute('data-mode', mode)
} catch {}
