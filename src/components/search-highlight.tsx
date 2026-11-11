import { Fragment } from "react";
import { textMatches } from "@/lib/text-search";

export default function SearchHighlight({ text, query }: { text: string; query: string }) {
  const matches = textMatches(text, query);
  return <>{matches.map((match, index) => <Fragment key={match.start}>
    {text.slice(index ? matches[index - 1].end : 0, match.start)}
    <mark className="rounded-[2px] bg-[#ffe066] text-[#292929]">{text.slice(match.start, match.end)}</mark>
  </Fragment>)}{text.slice(matches.at(-1)?.end || 0)}</>;
}
