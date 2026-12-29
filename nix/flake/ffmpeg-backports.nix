{ nixpkgsRev, verifiedNixpkgsRevisions }:
final: prev: {
  # Covers pkgs.ffmpeg in nix/tools.nix, including ffmpeg, ffplay and ffprobe.
  # Versioned attributes such as pkgs.ffmpeg_9 and other variants are outside this overlay.
  ffmpeg =
    if prev.ffmpeg.version == "9.0.2" then
      prev.ffmpeg.overrideAttrs (old: {
        patches = (old.patches or [ ]) ++ [
          (final.fetchurl {
            name = "CVE-2026-161862.patch";
            url = "https://github.com/FFmpeg/FFmpeg/commit/e0dcf2dc9e838783de8083ea3428b2006f92e530.diff";
            hash = "sha256-TUZPxkmZWm9I03mcBwYYnU+Jri9emEOMhC0vdE4MdCQ=";
          })
          (final.fetchurl {
            name = "CVE-2026-161863.patch";
            url = "https://github.com/FFmpeg/FFmpeg/commit/0125084921c5c4a1ee81b061f05fd3c54acf4dcf.diff";
            hash = "sha256-tR+syBVEH1/dnCA6KZ35MzFr4yT/W2ozRuDm4O5N0Cw=";
          })
          (final.fetchurl {
            name = "CVE-2026-161864.patch";
            url = "https://github.com/FFmpeg/FFmpeg/commit/a9054435eb40455e32466a19dcb76e8d43e820ca.diff";
            hash = "sha256-k9AACFV/FxSAmorgKRJQfiLJqPX1J1oDFSlKzR/6uaM=";
          })
          (final.fetchurl {
            name = "CVE-2026-161865.patch";
            url = "https://github.com/FFmpeg/FFmpeg/commit/9ae1aef33624d8ce4cd91984e484c3dd970f0a1f.diff";
            hash = "sha256-9bBMjWQAyvkzD3yAwzLUReb+FWnCEYBUw1YSW6DJAtI=";
          })
          (final.fetchurl {
            name = "CVE-2026-161866.patch";
            url = "https://github.com/FFmpeg/FFmpeg/commit/b6671d0c1de84ba6a5a35e240a06c32c4992047a.diff";
            hash = "sha256-4+mlB4AI87JCL/SDgVuliG8cfl6QSVa/l20FSioa8A8=";
          })
        ];
      })
    else if builtins.elem nixpkgsRev verifiedNixpkgsRevisions then
      prev.ffmpeg
    else
      throw ''
        FFmpeg ${prev.ffmpeg.version} has not been verified for CVE-2026-161862 through CVE-2026-161866.
        Verify all five fixes in the source or patches before recording this nixpkgs revision in nix/flake/pkgs.nix.
      '';
}
