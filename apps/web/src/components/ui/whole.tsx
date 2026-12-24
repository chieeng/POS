import { splitWhole } from '@/lib/keep-whole';

/** Shows a text where "155 g" and receipt numbers never break over two lines. */
export function Whole({ children }: { children: string }) {
  return (
    <>
      {splitWhole(children).map((piece, index) =>
        piece.whole ? (
          <span key={index} className="whitespace-nowrap">
            {piece.text}
          </span>
        ) : (
          piece.text
        ),
      )}
    </>
  );
}

/** "Voids · 2": the count at the end stays with the word before it, never alone on a line. */
export function KeepCount({ children }: { children: string }) {
  const end = /\S+ · \d+(?: \S+)?$/.exec(children);
  if (!end) return <>{children}</>;
  return (
    <>
      {children.slice(0, end.index)}
      <span className="whitespace-nowrap">{end[0]}</span>
    </>
  );
}
