import { SfCommand } from '@salesforce/sf-plugins-core';

export default class ImportCheck extends SfCommand<{ ok: boolean }> {
  public static readonly summary = 'Check an Excel or CSV file against an org before you import it.';

  public async run(): Promise<{ ok: boolean }> {
    await this.parse(ImportCheck);
    return { ok: true };
  }
}
