let
  # Record an exact revision only after verifying all six backports in its FFmpeg source or patches:
  # CVE-2026-161862 through CVE-2026-161866 and the HLS test fix (FFmpeg #24579, commit 9a9b70bb).
  # If an update is unverified, keep or restore the last working pin and its backports together.
  verifiedRevisions = [ ];
in
{
  verifiedNixpkgsRevisions = verifiedRevisions;

  # This is the CLI package in nix/tools.nix on Darwin, NixOS and Linux Home Manager.
  # The nixpkgs ffmpeg and ffmpeg_9 attributes still supply their own consumers.
  package =
    {
      pkgs,
      nixpkgsRev,
      verifiedNixpkgsRevisions ? verifiedRevisions,
    }:
    if builtins.elem nixpkgsRev verifiedNixpkgsRevisions then
      pkgs.ffmpeg
    else if pkgs.ffmpeg.version == "9.0.2" then
      pkgs.ffmpeg.overrideAttrs (old: {
        patches = (old.patches or [ ]) ++ [
          (pkgs.fetchurl {
            name = "CVE-2026-161862.patch";
            url = "https://github.com/FFmpeg/FFmpeg/commit/e0dcf2dc9e838783de8083ea3428b2006f92e530.diff";
            hash = "sha256-TUZPxkmZWm9I03mcBwYYnU+Jri9emEOMhC0vdE4MdCQ=";
          })
          (pkgs.fetchurl {
            name = "CVE-2026-161863.patch";
            url = "https://github.com/FFmpeg/FFmpeg/commit/0125084921c5c4a1ee81b061f05fd3c54acf4dcf.diff";
            hash = "sha256-tR+syBVEH1/dnCA6KZ35MzFr4yT/W2ozRuDm4O5N0Cw=";
          })
          (pkgs.fetchurl {
            name = "CVE-2026-161864.patch";
            url = "https://github.com/FFmpeg/FFmpeg/commit/a9054435eb40455e32466a19dcb76e8d43e820ca.diff";
            hash = "sha256-k9AACFV/FxSAmorgKRJQfiLJqPX1J1oDFSlKzR/6uaM=";
          })
          (pkgs.fetchurl {
            name = "CVE-2026-161865.patch";
            url = "https://github.com/FFmpeg/FFmpeg/commit/9ae1aef33624d8ce4cd91984e484c3dd970f0a1f.diff";
            hash = "sha256-9bBMjWQAyvkzD3yAwzLUReb+FWnCEYBUw1YSW6DJAtI=";
          })
          (pkgs.fetchurl {
            name = "CVE-2026-161866.patch";
            url = "https://github.com/FFmpeg/FFmpeg/commit/b6671d0c1de84ba6a5a35e240a06c32c4992047a.diff";
            hash = "sha256-4+mlB4AI87JCL/SDgVuliG8cfl6QSVa/l20FSioa8A8=";
          })
          # FFmpeg #24579: keep the release/9.0 FATE fixture and its references together.
          (pkgs.fetchurl {
            name = "ffmpeg-fate-seek-hls.patch";
            url = "https://github.com/FFmpeg/FFmpeg/commit/9a9b70bb8c96c633f6e588c79f769964b10213b5.diff";
            hash = "sha256-vaX81XWaCUzA9M9DUjUrleQ2m56QD/wjwo9khZtC+MY=";
          })
        ];
      })
    else
      throw ''
        FFmpeg ${pkgs.ffmpeg.version} is from an unverified nixpkgs revision.
        Verify all six backports in the source or patches before recording this revision in nix/flake/ffmpeg-backports.nix:
        CVE-2026-161862 through CVE-2026-161866 and the HLS test fix (FFmpeg #24579, commit 9a9b70bb).
        Until then, keep or restore the last working pin and its backports together.
      '';
}
