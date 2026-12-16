# Architecture

The desktop app serves React through Express on localhost and stores the workspace in SQLite. A separately built browser edition uses IndexedDB for chapters, records, and folder handles.

Chapter uploads pass through a bounded conversion pipeline. An HTML normalizer preserves permitted markup and removes active content. Directory scans gather candidates by relative path and source revision. A completed scan updates the current set for each source. Failed reads retain the previous good copy.

Desktop Drive uses PKCE and the device’s credential store. Recursive scan uses the Drive read-only grant. The file Picker grant is kept separately. Browser folder access follows the permission granted through the system picker.

The review engine links local grammar, timeline, character, lore, and canon findings to chapter passages or references. The public site serves static application files. It creates no shared manuscript store.
