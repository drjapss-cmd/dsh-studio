// On Windows, CLIs installed by npm are .cmd shims and can only run through cmd.exe; and cmd.exe treats
// & | < > ^ % " as syntax characters - arguments containing them truncate the command.
//
// Hit twice on a real machine on 2026-11-20:
//   1) the --page-token of Drive list contained `|` -> cmd treated it as a pipe and the command was ruined;
//   2) a deliverable title contained `&` ("Refund&Reconciliation") -> the upload command broke at the &.
// So when going through cmd.exe, every argument must be quoted (inside quotes these characters are safe text).

const NEEDS_QUOTE = /[\s&|<>^%"'`()]/

/** Argument for cmd.exe: wrap in double quotes when it contains whitespace or cmd syntax characters (inner quotes doubled). */
export function quoteForCmd(args) {
  return (Array.isArray(args) ? args : []).map(raw => {
    const arg = String(raw ?? '')
    if (arg === '') return '""'
    if (!NEEDS_QUOTE.test(arg)) return arg
    return `"${arg.replace(/"/g, '""')}"`
  })
}

/** Assemble spawn arguments: on Windows go through cmd /c (quoted), other platforms unchanged. */
export function commandArgs(command, args, platform = process.platform, comspec = process.env.ComSpec) {
  if (platform === 'win32') return { file: comspec ?? 'cmd.exe', argv: ['/c', command, ...quoteForCmd(args)] }
  return { file: command, argv: [...args] }
}
