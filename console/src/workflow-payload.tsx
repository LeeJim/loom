import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";

const markdownFields = /^(?:body|plan|prompt|response|feedback|markdown|.*[_-](?:md|markdown)|.*Markdown)$/i;
const markdownSyntax = /(?:^|\n)\s*(?:#{1,6}\s|\x60{3,}|~{3,}|[-*+]\s|\d+[.)]\s|>\s|\|.*\|)|\[[^\]\n]+\]\(|\*\*[^*]+\*\*|\x60[^\x60\n]+\x60/;
const markdownPlugins = [remarkGfm];

function parseContainer(value: string): unknown {
  if (!/^\s*[\[{]/.test(value)) return value;
  try {
    return JSON.parse(value);
  } catch {
    return value;
  }
}

export function WorkflowPayload({ value, field }: { value: unknown; field?: string }) {
  const data = typeof value === "string" ? parseContainer(value) : value;
  if (Array.isArray(data)) {
    return data.length ? <ol className="workflow-payload-list">
      {data.map((item, index) => <li key={index}><WorkflowPayload value={item} field={field} /></li>)}
    </ol> : <code>[]</code>;
  }
  if (data && typeof data === "object") {
    const fields = Object.entries(data);
    return fields.length ? <dl className="workflow-payload-fields">
      {fields.map(([name, item]) => <div key={name}>
        <dt>{name}</dt>
        <dd><WorkflowPayload value={item} field={name} /></dd>
      </div>)}
    </dl> : <code>{"{}"}</code>;
  }
  if (typeof data === "string") {
    return (field && markdownFields.test(field)) || markdownSyntax.test(data)
      ? <div className="workflow-payload-markdown">
        <Markdown remarkPlugins={markdownPlugins} skipHtml
          components={{ img: ({ alt }) => <span>{alt}</span> }}>{data}</Markdown>
      </div>
      : data.length ? <div className="workflow-payload-text">{data}</div> : <code>{'""'}</code>;
  }
  return <code>{data === undefined ? "—" : String(data)}</code>;
}
