import { describe, expect, it } from 'vitest';
import { planImport, planUndo, readCollection, readCsv } from '../importCollection';

const owned = (name: string, quantity: number) => ({ key: name.toLowerCase(), name, quantity });

describe('reading exported collections', () => {
  it('adds up printings, and reads quoted names and two-part cards', () => {
    const f = readCsv('﻿Name,Set code,Foil,Quantity\r\n"Ragavan, Nimble Pilferer",MH2,normal,1\r\n"Ragavan, Nimble Pilferer",MUL,foil,2\r\nFire // Ice,MH2,normal,4\r\n"Henzie ""Toolbox"" Torre",NCC,normal,1\r\n')!;
    expect(f.entries).toEqual([
      { name: 'Ragavan, Nimble Pilferer', quantity: 3 },
      { name: 'Fire // Ice', quantity: 4 },
      { name: 'Henzie "Toolbox" Torre', quantity: 1 },
    ]);
    expect(f.unparsed).toEqual([]);
  });

  it('uses the owned count, not the copies for trade', () => {
    expect(readCsv('"Count","Tradelist Count","Name","Edition"\n"4","1","Consider","mid"\n"0","0","Opt","dom"')!.entries).toEqual([{ name: 'Consider', quantity: 4 }]);
  });

  it('copes with a sep= line and semicolons', () => {
    expect(readCsv('"sep=,"\nFolder Name,Quantity,Trade Quantity,Card Name\nMain,2,0,Fury')!.entries).toEqual([{ name: 'Fury', quantity: 2 }]);
    expect(readCsv('Quantity;Name\n3;Opt')!.entries).toEqual([{ name: 'Opt', quantity: 3 }]);
  });

  it('prefers the plain name over one with printing details', () => {
    expect(readCsv('Quantity,Name,Simple Name\n1,Fury (Borderless),Fury')!.entries).toEqual([{ name: 'Fury', quantity: 1 }]);
  });

  it('leaves out lists next to binders, but not a list exported alone', () => {
    const head = 'Binder Name,Binder Type,Name,Quantity\n';
    expect(readCsv(`${head}Red,binder,Fury,1\nWant,list,Opt,4`)).toMatchObject({ entries: [{ name: 'Fury', quantity: 1 }], onLists: 4 });
    expect(readCsv(`${head}Want,list,Opt,4`)).toMatchObject({ entries: [{ name: 'Opt', quantity: 4 }], onLists: 0 });
  });

  it('reports rows it cannot read', () => {
    expect(readCsv('Name,Quantity\nFury,two\nOpt,1')).toMatchObject({ entries: [{ name: 'Opt', quantity: 1 }], unparsed: ['Fury,two'] });
  });

  it('still reads plain lists, whose card names can hold commas', () => {
    expect(readCsv('4 Ragavan, Nimble Pilferer\n4 Opt')).toBeUndefined();
    expect(readCollection('4 Ragavan, Nimble Pilferer\n\n1 Opt').entries).toEqual([
      { name: 'Ragavan, Nimble Pilferer', quantity: 4 },
      { name: 'Opt', quantity: 1 },
    ]);
  });
});

describe('planning an import', () => {
  const rows = [owned('Opt', 4), owned('Fury', 1), owned('Sink into Stupor', 2)];
  const file = [
    { name: 'Opt', quantity: 4 },
    { name: 'Sink into Stupor // Soporific Springs', quantity: 3 },
    { name: 'Consider', quantity: 1 },
  ];

  it('adds on top', () => {
    expect(planImport(rows, file, 'add').map((c) => [c.name, c.before, c.after])).toEqual([
      ['Opt', 4, 8],
      ['Sink into Stupor', 2, 5],
      ['Consider', 0, 1],
    ]);
  });

  it('matches the file, removing what is not in it', () => {
    expect(planImport(rows, file, 'match').map((c) => [c.name, c.before, c.after])).toEqual([
      ['Fury', 1, 0],
      ['Sink into Stupor', 2, 3],
      ['Consider', 0, 1],
    ]);
  });

  it('undoes an import but keeps copies added since', () => {
    const done = planImport(rows, file, 'match');
    const now = [owned('Opt', 4), owned('Sink into Stupor', 3), owned('Consider', 2)];
    expect(planUndo(now, done).map((c) => [c.name, c.after])).toEqual([
      ['Fury', 1],
      ['Sink into Stupor', 2],
      ['Consider', 1],
    ]);
  });
});
