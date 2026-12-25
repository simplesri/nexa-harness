import { useEffect, useRef } from "react";
import * as monaco from "monaco-editor/editor/editor.api.js";
import "monaco-editor/languages/definitions/markdown/register.js";
import EditorWorker from "monaco-editor/editor/editor.worker.js?worker";

const scope = globalThis as unknown as {
  MonacoEnvironment?: { getWorker(): Worker };
};
scope.MonacoEnvironment = { getWorker: () => new EditorWorker() };

function editorTheme(): string {
  if (typeof document === "undefined") return "vs";
  const classes = document.body.classList;
  if (classes.contains("vscode-high-contrast"))
    return classes.contains("vscode-high-contrast-light") ? "hc-light" : "hc-black";
  return classes.contains("vscode-dark") ? "vs-dark" : "vs";
}

export interface KnowledgeEditorProps {
  readonly value: string;
  readonly onChange: (value: string) => void;
  readonly readOnly?: boolean;
  readonly ariaLabel: string;
}

/** Monaco Markdown editor for OKF documents, themed to the VS Code host. */
export function KnowledgeEditor({
  value,
  onChange,
  readOnly = false,
  ariaLabel,
}: KnowledgeEditorProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const editorRef = useRef<monaco.editor.IStandaloneCodeEditor | undefined>(undefined);
  const onChangeRef = useRef(onChange);
  const applyingRef = useRef(false);
  onChangeRef.current = onChange;

  useEffect(() => {
    const container = containerRef.current;
    if (container === null) return;
    const editor = monaco.editor.create(container, {
      value,
      language: "markdown",
      theme: editorTheme(),
      readOnly,
      automaticLayout: true,
      minimap: { enabled: false },
      wordWrap: "on",
      lineNumbers: "on",
      scrollBeyondLastLine: false,
      fontSize: 13,
      tabSize: 2,
      insertSpaces: true,
      ariaLabel,
      scrollbar: { alwaysConsumeMouseWheel: false },
      fixedOverflowWidgets: true,
    });
    editorRef.current = editor;
    const subscription = editor.onDidChangeModelContent(() => {
      if (applyingRef.current) return;
      onChangeRef.current(editor.getValue());
    });
    return () => {
      subscription.dispose();
      editor.dispose();
      editorRef.current = undefined;
    };
    // The editor is created once; value and readOnly follow through effects below.
  }, []);

  useEffect(() => {
    const editor = editorRef.current;
    if (editor === undefined) return;
    if (editor.getValue() !== value) {
      applyingRef.current = true;
      editor.setValue(value);
      applyingRef.current = false;
    }
  }, [value]);

  useEffect(() => {
    editorRef.current?.updateOptions({ readOnly });
  }, [readOnly]);

  useEffect(() => {
    monaco.editor.setTheme(editorTheme());
  }, []);

  return <div className="knowledge-editor" ref={containerRef} />;
}