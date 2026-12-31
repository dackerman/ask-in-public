import { memo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import Markdown, { type Components, defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import rehypeKatex from "rehype-katex";
import "katex/dist/katex.min.css";
import {
  Download,
  Image as ImageIcon,
  Maximize2,
  FileDown,
} from "lucide-react";
import type { Attachment } from "../shared/thread";
import { CopyButton, Dialog } from "./components";

function Picture({
  src,
  alt,
  remote = false,
}: {
  src: string;
  alt: string;
  remote?: boolean;
}) {
  const [allowed, allow] = useState(!remote);
  const [failed, fail] = useState(false);
  const [large, expand] = useState(false);
  const url = URL.parse(src, location.href);
  if (
    !url ||
    (remote && (!/^https:\/\//i.test(src) || url.protocol !== "https:"))
  )
    return <em>{alt || "Image unavailable"}</em>;
  if (!allowed)
    return (
      <button
        type="button"
        className="image-consent"
        onClick={() => allow(true)}
      >
        <ImageIcon />
        <span>
          Load image from {url.hostname}
          <small>{alt || "External image"} · Contacts this site</small>
        </span>
      </button>
    );
  if (failed)
    return (
      <a href={src} target="_blank" rel="noopener noreferrer">
        Open {alt || "image"}
      </a>
    );
  const img = (
    <img
      src={src}
      referrerPolicy="no-referrer"
      alt={alt || "Generated image"}
      onError={() => fail(true)}
    />
  );
  return (
    <span className="picture">
      <button
        type="button"
        aria-label="Expand image"
        onClick={() => expand(true)}
      >
        {img}
        <Maximize2 />
      </button>
      {!remote && (
        <a
          className="image-download"
          download
          href={src}
          aria-label="Download image"
        >
          <Download />
        </a>
      )}
      {large &&
        createPortal(
          <Dialog title="Image" close={() => expand(false)}>
            {img}
          </Dialog>,
          document.body,
        )}
    </span>
  );
}
function Media({ file }: { file: Attachment }) {
  const { url, mediaType } = file;
  if (/^image\/(png|webp|jpeg|gif|avif)$/.test(mediaType))
    return <Picture src={url} alt="Generated image" />;
  return (
    <div className="media">
      {/^audio\/(mpeg|wav|mp4|ogg|webm|flac)$/.test(mediaType) && (
        <audio src={url} controls preload="metadata" />
      )}
      {/^video\/(mp4|webm)$/.test(mediaType) && (
        <video src={url} controls preload="metadata" playsInline />
      )}
      <a href={url} download>
        <FileDown /> Download {mediaType} · {Math.ceil(file.size / 1024)} KB
      </a>
    </div>
  );
}
function Code({ children }: { children?: ReactNode }) {
  const [code, setCode] = useState("");
  return (
    <div className="snippet">
      <div className="row">
        <span>Code</span>
        <CopyButton value={code} label="Copy code" />
      </div>
      <pre
        ref={(node) => {
          if (node) setCode(node.textContent ?? "");
        }}
      >
        {children}
      </pre>
    </div>
  );
}
const components: Components = {
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noopener noreferrer nofollow">
      {children}
    </a>
  ),
  img: ({ src, alt }) =>
    typeof src === "string" && src ? (
      <Picture key={src} src={src} alt={alt ?? ""} remote />
    ) : (
      <em>{alt || "Image"}</em>
    ),
  pre: Code,
  table: ({ children }) => (
    <div className="table-scroll">
      <table>{children}</table>
    </div>
  ),
};
const math = {
  trust: false,
  strict: "ignore",
  maxSize: 15,
  maxExpand: 400,
  throwOnError: false,
};
function Text({ value }: { value: string }) {
  return (
    <Markdown
      skipHtml
      remarkPlugins={[remarkGfm, [remarkMath, { singleDollarTextMath: false }]]}
      rehypePlugins={[[rehypeKatex, math]]}
      components={components}
      urlTransform={defaultUrlTransform}
    >
      {value}
    </Markdown>
  );
}
export default memo(function Answer({
  answer,
  files = [],
}: {
  answer: string;
  files?: Attachment[];
}) {
  let cursor = 0;
  const nodes: ReactNode[] = [];
  for (const file of files) {
    if (file.offset > cursor)
      nodes.push(
        <Text key={cursor} value={answer.slice(cursor, file.offset)} />,
      );
    nodes.push(<Media key={file.url} file={file} />);
    cursor = file.offset;
  }
  if (cursor < answer.length)
    nodes.push(<Text key={cursor} value={answer.slice(cursor)} />);
  return <>{nodes}</>;
});
