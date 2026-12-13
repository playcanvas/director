// the theme the person chose, set before the first paint: viewer.js is a module, which runs once the page is parsed.
// the key and the themes are viewer.js's THEME_KEY and THEMES
{
    const t = localStorage.getItem('director.theme');
    if (t === 'light' || t === 'dark') {
        document.documentElement.dataset.theme = t;
    }
}
