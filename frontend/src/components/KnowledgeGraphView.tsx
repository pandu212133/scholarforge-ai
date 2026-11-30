import React, { useEffect, useRef, useState } from 'react';
import cytoscape from 'cytoscape';
import mermaid from 'mermaid';
import type { GraphEdge, GraphNode, TopicNode } from '../types/domain';

interface Props {
  docTitle: string;
  nodes: GraphNode[];
  edges: GraphEdge[];
  topics: TopicNode[];
  onSelectTopic: (topicId: string) => void;
}

export const KnowledgeGraphView: React.FC<Props> = ({ docTitle, nodes, edges, topics, onSelectTopic }) => {
  const cyRef = useRef<HTMLDivElement>(null);
  const [selectedNode, setSelectedNode] = useState<GraphNode | null>(null);
  const [mermaidSvg, setMermaidSvg] = useState<string>('');

  useEffect(() => {
    if (!cyRef.current || !nodes.length) return;
    const nodeIds = new Set(nodes.map((n) => n.id));
    const elements = [
      ...nodes.map((n) => ({ data: { id: n.id, label: n.label.slice(0, 36), full: n } })),
      ...edges
        .filter((e) => nodeIds.has(e.source) && nodeIds.has(e.target))
        .map((e) => ({ data: { id: e.id, source: e.source, target: e.target, label: e.relation } })),
    ];

    const cy = cytoscape({
      container: cyRef.current,
      elements,
      style: [
        {
          selector: 'node',
          style: {
            'background-color': '#0f4c81',
            label: 'data(label)',
            color: '#f8fafc',
            'font-size': '10px',
            'text-valign': 'center',
            'text-wrap': 'wrap',
            'text-max-width': '90px',
            width: 'label',
            height: 'label',
            padding: '8px',
            shape: 'round-rectangle',
          },
        },
        {
          selector: 'edge',
          style: {
            width: 1.5,
            'line-color': '#64748b',
            'target-arrow-color': '#64748b',
            'target-arrow-shape': 'triangle',
            'curve-style': 'bezier',
            label: 'data(label)',
            'font-size': '8px',
            color: '#94a3b8',
          },
        },
      ],
      layout: { name: 'breadthfirst', padding: 16, directed: true },
    });

    cy.on('tap', 'node', (evt) => {
      const full = evt.target.data('full') as GraphNode;
      setSelectedNode(full);
    });

    return () => cy.destroy();
  }, [nodes, edges]);

  useEffect(() => {
    const safeTitle = (docTitle || 'Document').replace(/["[\]()]/g, '');
    const branchLines = topics.slice(0, 8).map((t, i) => `  Root["${safeTitle}"] --> T${i}["${t.title.replace(/["[\]()]/g, '').slice(0, 32)}"]`);
    const def = `flowchart LR\n${branchLines.join('\n') || '  Root["Import & Research a PDF"]'}`;
    mermaid.initialize({ startOnLoad: false, theme: 'neutral', securityLevel: 'strict' });
    mermaid
      .render(`sf-mermaid-${Date.now()}`, def)
      .then((res) => setMermaidSvg(res.svg))
      .catch(() => setMermaidSvg(''));
  }, [docTitle, topics]);

  return (
    <div className="space-y-4">
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
        <div className="flex items-center justify-between mb-2">
          <h2 className="text-base font-bold">Interactive Knowledge Graph (Cytoscape)</h2>
          <span className="text-xs text-slate-500">{nodes.length} nodes · {edges.length} edges</span>
        </div>
        {nodes.length ? (
          <div ref={cyRef} className="w-full h-80 rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-950/90" />
        ) : (
          <p className="text-sm text-slate-500">Run Deep Research on at least one topic to populate the Knowledge Graph.</p>
        )}
        {selectedNode && (
          <div className="mt-3 p-3 rounded-lg bg-slate-100 dark:bg-slate-800 text-sm flex items-center justify-between gap-2">
            <div>
              <strong>{selectedNode.label}</strong>
              <span className="ml-2 text-xs text-slate-500">({selectedNode.nodeType})</span>
            </div>
            {selectedNode.topicId && (
              <button
                type="button"
                onClick={() => onSelectTopic(selectedNode.topicId!)}
                className="px-3 py-1 rounded-lg bg-sky-700 text-white text-xs font-semibold"
              >
                Open Topic Dossier
              </button>
            )}
          </div>
        )}
      </div>

      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 overflow-x-auto">
        <h2 className="text-base font-bold mb-2">Concept Map (Mermaid)</h2>
        {mermaidSvg ? (
          <div className="min-w-[420px]" dangerouslySetInnerHTML={{ __html: mermaidSvg }} />
        ) : (
          <p className="text-sm text-slate-500">Concept map renders automatically once topics are discovered.</p>
        )}
      </div>
    </div>
  );
};
