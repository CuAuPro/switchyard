import { parseVariables, readVariablesFile } from './environment-variables';

describe('parseVariables', () => {
  it('accepts a whole dotenv file with BOM, CRLF, comments, whitespace and export', () => {
    expect(
      parseVariables(
        '\uFEFF# Settings\r\n\r\n  # Comment\r\n export HOST = example.com # Host\r\nEMPTY=\r\n',
      ),
    ).toEqual({ HOST: 'example.com', EMPTY: '' });
  });

  it('removes wrapping quotes and preserves spaces, hashes and equals inside them', () => {
    expect(
      parseVariables(
        'PASSWORD="  value#with=characters  " # Comment\nSINGLE=\'literal # value\'\nBACKTICK=`literal # value`',
      ),
    ).toEqual({
      PASSWORD: '  value#with=characters  ',
      SINGLE: 'literal # value',
      BACKTICK: 'literal # value',
    });
  });

  it('handles Oracle descriptors and additional equals signs', () => {
    const descriptor =
      '(DESCRIPTION=(ADDRESS=(PROTOCOL=TCP)(HOST=db.invalid)(PORT=1521))(CONNECT_DATA=(SID=test)))';
    expect(
      parseVariables(`ORACLE_CONNECT_STRING=${descriptor}\nTOKEN=a=b==`),
    ).toEqual({ ORACLE_CONNECT_STRING: descriptor, TOKEN: 'a=b==' });
  });

  it('supports multiline quotes and double-quoted newline escapes', () => {
    expect(
      parseVariables(
        'CERT="first  \n# part of value\nlast"\nESCAPED="a\\nb\\rc"\nLITERAL=\'a\\nb\'',
      ),
    ).toEqual({
      CERT: 'first  \n# part of value\nlast',
      ESCAPED: 'a\nb\rc',
      LITERAL: 'a\\nb',
    });
  });

  it('keeps shell expressions and dollar signs literal', () => {
    expect(parseVariables('VALUE=${OTHER} $(command) $literal')).toEqual({
      VALUE: '${OTHER} $(command) $literal',
    });
  });

  it('preserves escaped quotes and Windows paths, including a trailing backslash', () => {
    const text = String.raw`PATH='C:\work\'
MESSAGE="say \"hello\" # still inside"
VALUE='test' # comment with 'quotes'`;
    expect(parseVariables(text)).toEqual({
      PATH: 'C:\\work\\',
      MESSAGE: 'say \\"hello\\" # still inside',
      VALUE: 'test',
    });
  });

  it('keeps the last duplicate and supports an explicit empty replacement', () => {
    expect(parseVariables('KEY=before\nKEY=after\nEMPTY=""')).toEqual({
      KEY: 'after',
      EMPTY: '',
    });
  });

  it('handles special object keys without changing the result prototype', () => {
    const result = parseVariables('__proto__=literal\nconstructor=value');
    expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
    expect(Object.getOwnPropertyDescriptor(result, '__proto__')?.value).toBe(
      'literal',
    );
  });

  for (const text of [
    'NO_EQUALS secret-value',
    '1KEY=secret-value',
    'KEY="secret-value" trailing',
    'KEY="secret-value',
  ]) {
    it(`rejects invalid input without including its value in the error (${text.indexOf('=')})`, () => {
      let error = '';
      try {
        parseVariables(`# Comment\n${text}`);
      } catch (caught) {
        error = (caught as Error).message;
      }
      expect(error).toContain('line 2');
      expect(error).not.toContain('secret-value');
    });
  }
});

describe('readVariablesFile', () => {
  it('validates uploads while preserving their comments and formatting for review', async () => {
    const text = '# Keep comments\nKEY="value"\n';
    await expectAsync(
      readVariablesFile(new File([text], '.env')),
    ).toBeResolvedTo(text);
  });

  it('rejects invalid files and files over 64 KB', async () => {
    await expectAsync(
      readVariablesFile(new File(['invalid'], '.env')),
    ).toBeRejectedWithError(/line 1/);
    const read = jasmine.createSpy().and.resolveTo('KEY=value');
    await expectAsync(
      readVariablesFile({ size: 65537, text: read }),
    ).toBeRejectedWithError(/64 KB/);
    expect(read).not.toHaveBeenCalled();
  });
});
