import React, { useState } from 'react';
import { fictionName, fictionSidebar, groupByAct } from '../shared/fiction.mjs';
import { sections } from './navigation.mjs';

const storageKey = 'narrative-atlas.sidebar-groups';

function initialOpen() {
  try { return { Workspace: true, Review: true, Knowledge: true, Tools: true, ...JSON.parse(localStorage.getItem(storageKey) ?? '{}') }; }
  catch { return { Workspace: true, Writing: true, Knowledge: true, Tools: true }; }
}

function StoryLinks({ groups, active, page, chapter, link }) {
  const [expanded, setExpanded] = useState(() => new Set([active]));
  const order = fictionSidebar(groups, active);
  if (!order.length) return null;
  return <section className="sidebar-fictions" aria-label="Fiction chapters"><h2>Fiction</h2>
    {order.map((key, index) => {
      const id = `sidebar-book-${index}`;
      const open = expanded.has(key);
      return <div className="sidebar-book" key={key}>
        <div className="sidebar-book-heading">
          <button type="button" className="disclosure" aria-label={fictionName(key)} aria-expanded={open} aria-controls={id} onClick={() => setExpanded(current => {
            const updated = new Set(current);
            if (updated.has(key)) updated.delete(key);
            else updated.add(key);
            return updated;
          })}><span aria-hidden="true">{open ? '▾' : '▸'}</span></button>
          <a href={link({ page: 'library', story: key })} aria-current={page === 'library' && active === key ? 'page' : undefined}>{fictionName(key)}</a>
        </div>
        <div className="sidebar-book-chapters" id={id} hidden={!open}>{open && groupByAct(groups.get(key)).map(({ name, items }) => <div className="sidebar-act" key={name ?? 'unlabelled'}>
          {name && <h3>{name}</h3>}
          {items.map(item => <a key={item.id} href={link({ page: 'preview', story: key, chapter: item.id })}
            aria-current={page === 'preview' && chapter === item.id ? 'page' : undefined}>
            <span className="sidebar-chapter-number" aria-label={item.number ? `Chapter ${item.number}` : undefined}>{item.number ?? '—'}</span><span>{item.title}</span>
          </a>)}
        </div>)}</div>
      </div>;
    })}
  </section>;
}

export function Sidebar({ page, chapter, active, groups, link }) {
  const [openGroups, setOpenGroups] = useState(initialOpen);
  const [mobileOpen, setMobileOpen] = useState(false);

  function toggleGroup(label) {
    setOpenGroups(previous => {
      const updated = { ...previous, [label]: !previous[label] };
      try { localStorage.setItem(storageKey, JSON.stringify(updated)); } catch { /* Keep session state. */ }
      return updated;
    });
  }

  return <aside className={`atlas-sidebar${mobileOpen ? ' is-open' : ''}`}>
    <a className="brand" href="./"><span className="brand-mark" aria-hidden="true">N</span><span>Narrative Atlas</span></a>
    <button type="button" className="secondary atlas-menu" aria-expanded={mobileOpen} aria-controls="atlas-navigation" onClick={() => setMobileOpen(value => !value)}>Menu</button>
    <nav aria-label="Narrative Atlas" id="atlas-navigation" onClick={event => {
      if (event.target.closest('a')) setMobileOpen(false);
    }}>
      {sections.map((section, index) => <React.Fragment key={section.label}>
        <section className="sidebar-section"><h2><button type="button" className="section-disclosure" aria-expanded={openGroups[section.label]} aria-controls={`section-${index}`} onClick={() => toggleGroup(section.label)}>
          {section.label}<span aria-hidden="true">{openGroups[section.label] ? '▾' : '▸'}</span></button></h2>
          <div id={`section-${index}`} hidden={!openGroups[section.label]}>
            {section.items.map(([id, name, glyph]) => {
              const scope = ['home', 'library', 'import', 'settings', 'extensions'].includes(id) ? undefined : active;
              return <a key={id} href={link({ page: id, story: scope })} aria-current={page === id && (id !== 'library' || !active) ? 'page' : undefined}>
                <span className="nav-glyph" aria-hidden="true">{glyph}</span> {name}
              </a>;
            })}
          </div>
        </section>
        {index === 0 && active && <StoryLinks key={active} {...{ groups, active, page, chapter, link }} />}
      </React.Fragment>)}
    </nav>
  </aside>;
}
