# Shell command that fails unless every path is intact and signed by this Apple
# team. The requirement names Apple's root, so a self-made certificate that only
# carries the same team ID does not pass. codesign is part of macOS.
team: paths: ''
  /usr/bin/codesign --verify --deep --strict --verbose=2 \
    -R='anchor apple generic and certificate leaf[subject.OU] = "${team}"' ${paths}
''
