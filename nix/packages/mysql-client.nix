# The client half of Oracle's own macOS build. nixpkgs only has the 8.4 series.
{
  lib,
  stdenvNoCC,
  fetchurl,
}:
let
  lock = lib.importJSON ./mysql-client.json;
  signedBy = import ./signed-by.nix;
in
stdenvNoCC.mkDerivation {
  pname = "mysql-client";
  inherit (lock) version;
  src = fetchurl { inherit (lock) url hash; };
  installPhase = ''
    runHook preInstall
    mkdir -p $out/bin $out/lib/plugin $out/share/man/man1
    for tool in my_print_defaults mysql mysql_config_editor mysqladmin mysqlbinlog \
      mysqlcheck mysqldump mysqlimport mysqlshow mysqlslap perror; do
      cp "bin/$tool" $out/bin/
      cp "man/man1/$tool.1" $out/share/man/man1/ || true
    done
    # The tools load these by a path relative to themselves.
    cp -R lib/*.dylib $out/lib/
    cp -R lib/plugin/*.dylib lib/plugin/authentication_*_client.so $out/lib/plugin/
    cp -R share $out/share/mysql
    runHook postInstall
  '';
  # Stripping or patching breaks Oracle's signature.
  dontFixup = true;
  doInstallCheck = true;
  installCheckPhase = ''
    ${signedBy "VB5E2TV963" "$out/bin/*"}
    $out/bin/mysql --version
  '';
  meta.mainProgram = "mysql";
}
