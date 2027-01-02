_: prev: {
  # CVE-2026-163903 is fixed upstream in 7-Zip 26.07.
  _7zz =
    if prev.lib.versionOlder prev._7zz.version "26.07" then
      prev._7zz.overrideAttrs (old: {
        version = "26.07";
        src = old.src.override {
          tag = "26.07";
          hash = "sha256-l+P3HdqSQPkaI6Fw7MEDIlitT93vm0/Tx79gr7SyasE=";
        };
      })
    else
      prev._7zz;
}
