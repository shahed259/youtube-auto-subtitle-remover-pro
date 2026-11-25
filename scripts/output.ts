/**
 * Where a build goes: `dist` is what people load in Chrome. Tests build into their own folder, so
 * running them never replaces files under an extension that is loaded.
 */
export function outputFolder(args: readonly string[] = process.argv): string {
  return args.includes('--test') ? 'test-dist' : 'dist';
}
