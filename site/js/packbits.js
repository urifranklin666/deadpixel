/* PackBits compression shared by the PSD and TIFF writers.
 *
 * A literal block is 1..128 bytes (`length - 1`), a run is 3..128 copies
 * (`257 - run`), and 128 is a no-op. Short runs are folded into literals to
 * avoid the overhead of a run header for two bytes.
 */

export function packBits(input) {
  const row = input instanceof Uint8Array ? input : new Uint8Array(input);
  const out = [];
  let index = 0;
  while (index < row.length) {
    let run = 1;
    while (index + run < row.length && row[index + run] === row[index] && run < 128) run++;
    if (run >= 3) {
      out.push(257 - run, row[index]);
      index += run;
      continue;
    }
    let literal = 0;
    while (index + literal < row.length && literal < 128) {
      let nextRun = 1;
      while (index + literal + nextRun < row.length && row[index + literal + nextRun] === row[index + literal] && nextRun < 128) nextRun++;
      if (nextRun >= 3) break;
      literal++;
    }
    if (!literal) {
      out.push(257 - run, row[index]);
      index += run;
      continue;
    }
    out.push(literal - 1);
    for (let k = 0; k < literal; k++) out.push(row[index + k]);
    index += literal;
  }
  return Uint8Array.from(out);
}
