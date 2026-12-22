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
