# What the machine that evaluates knows and this public repository must not: the
# account name, and private modules. The build apps evaluate with --impure, which
# lets these reads work; pure evaluation can only build hosts that name their account.
{
  user =
    let
      user = builtins.getEnv "USER";
    in
    if user == "" || user == "root" then
      throw "evaluate this configuration as your own user with --impure (the build app)"
    else
      user;
  # A list, empty when the file does not exist.
  privateModule =
    file:
    let
      path = /. + "${builtins.getEnv "HOME"}/.config/dotfiles-private/${file}";
    in
    if builtins.pathExists path then [ path ] else [ ];
}
