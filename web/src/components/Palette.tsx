import { PALETTE, TYPE_META } from '../lib/model';

interface Props {
  onAdd: (key: string) => void;
}

export default function Palette({ onAdd }: Props) {
  const groups = ['基础', '预设'] as const;
  return (
    <aside className="panel palette">
      <div className="panel__title">卡片库</div>
      <p className="hint">拖到画布上，或点击添加。从卡片底部的圆点拖到另一张卡片即可连线。</p>
      {groups.map((g) => (
        <div key={g} className="palette__group">
          <div className="palette__group-title">{g}</div>
          {PALETTE.filter((p) => p.group === g).map((p) => (
            <button
              key={p.key}
              className={`palette__item palette__item--${p.type}`}
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData('application/cgx-card', p.key);
                e.dataTransfer.effectAllowed = 'move';
              }}
              onClick={() => onAdd(p.key)}
              title={p.hint}
            >
              <span className="palette__icon">{TYPE_META[p.type].icon}</span>
              <span className="palette__text">
                <b>{p.title}</b>
                <small>{p.hint}</small>
              </span>
            </button>
          ))}
        </div>
      ))}
    </aside>
  );
}
