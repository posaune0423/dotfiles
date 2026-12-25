# The client commands of PostgreSQL 18, from nixpkgs: pg_dump 17 cannot dump an
# 18 server. The server commands stay on 17, the version of the data folder on
# this Mac, so this package must win where both have a command.
{
  lib,
  runCommand,
  postgresql_18,
}:
lib.hiPrio (
  runCommand "postgresql-client-${postgresql_18.version}" { meta.mainProgram = "psql"; } ''
    mkdir -p $out/bin $out/share/man/man1
    for tool in clusterdb createdb createuser dropdb dropuser pg_dump pg_dumpall \
      pg_isready pg_restore pgbench psql reindexdb vacuumdb; do
      ln -s ${postgresql_18}/bin/$tool $out/bin/
      ln -s ${postgresql_18.man}/share/man/man1/$tool.1* $out/share/man/man1/
    done
  ''
)
