(() => {
  function readCookie(name) {
    var parts = ("; " + document.cookie).split("; " + name + "=");
    if (parts.length !== 2) return "";
    return parts[1].split(";").shift() || "";
  }
  var theme = readCookie("fd-theme");
  var dark = theme === "dark";
  if (!theme || theme === "system") {
    dark = window.matchMedia("(prefers-color-scheme: dark)").matches;
  }
  var root = document.documentElement;
  root.classList.remove("light", "dark");
  root.classList.add(dark ? "dark" : "light");
  var dir = readCookie("fd-dir") || readCookie("dir");
  if (dir === "rtl" || dir === "ltr") root.setAttribute("dir", dir);
  var locale = readCookie("fd-locale");
  if (locale === "ar" || locale === "en") root.setAttribute("lang", locale);
})();
