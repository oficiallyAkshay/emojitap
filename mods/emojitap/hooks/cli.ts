// Where the library's command line sits relative to this mod, most specific first. Claude
// Code installs a marketplace plugin by copying its folder alone, to
// <cache>/<marketplace>/<plugin>/<version>, so a marketplace-installed mod finds the hook
// plugin's copy beside it, at the version the two plugins ship at together.

/** Paths the `emojitap` command may be at, for a mod whose plugin root is `root`. */
export function cliCandidates(root: string): string[] {
  const version = root.split("/").filter(Boolean).at(-1);
  return [
    `${root}/../../plugins/emojitap/bin/emojitap`, // a checkout of the repository
    `${root}/../../emojitap/${version}/bin/emojitap`, // a marketplace install
  ];
}
