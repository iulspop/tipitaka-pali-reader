// Shared by the Worker and the browser when Flutter changes the address.
module.exports = function eligible(mode, pathname) {
  if (mode === "pilot")
    return /^\/(?:web\/)?read\/(?:mn1|dhp179-196)(?:\/|$)/.test(pathname);
  return (
    mode === "all" &&
    /^\/(?:(?:web\/)?read\/.+|library(?:\/.*)?|search(?:\/advanced)?)?$/.test(
      pathname,
    )
  );
};
