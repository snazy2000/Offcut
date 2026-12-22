const PART = String.raw`(?:\[[^\]\n]+\]|["\`][^"\`\n]+["\`]|[\w@#$]+)`;
/** Such as "users", "[my table]" and "sales.dbo.orders". */
const NAME = String.raw`${PART}(?:\.{1,2}${PART})*`;
const OBJECT = String.raw`(?:database|table|view|index|proc|procedure|function|trigger|schema|login|user|role|sequence|type|statistics|synonym|extension)`;
/** Such as "or replace", "unique nonclustered" and "global temporary". */
const KIND = String.raw`(?:(?:or\s+(?:replace|alter)|unique|(?:non)?clustered|columnstore|temp|temporary|global|materialized|external)\s+)*`;
const IF_EXISTS = String.raw`(?:(?:if\s+(?:not\s+)?exists|concurrently|only)\s+)*`;
/** What can follow the name in "alter table users add ...". */
const ACTION = String.raw`(?:add|alter|as|authorization|cascade|change|check|collate|disable|drop|enable|for|from|identified|modify|nocheck|on|owner|rebuild|rename|reorganize|returns|set|switch|with|without)`;

/** How statements start, with enough of what follows to tell them from English. */
const statements = [
  String.raw`select\b(?!\s+(?:an?|the|your|one|any|some) (?!from\b|as\b)\w)[\s\S]+?\bfrom\s+(?!(?:the|your|this|these|our|my)\b)(?:\(|${NAME})`,
  String.raw`select\s+(?:@|\d|'|top\b|(?:\w+\.)?\w+\()`,
  String.raw`insert\s+(?:into\s+)?${NAME}\s*(?:\(|\b(?:values|select|default|exec|set)\b)`,
  String.raw`update\s+[^;]{1,200}?\bset\s+${NAME}\s*[-+*/]?=`,
  String.raw`delete\s+(?:top\s*\(\d+\)\s*)?(?:${NAME}\s+)?from\s+${NAME}(?:\s+\w+)?\s*(?:;|$|\b(?:where|join|inner|left|using|output)\b)`,
  String.raw`merge\s+(?:into\s+)?${NAME}(?:\s+with\s*\([^)]*\))?(?:\s+(?:as\s+)?\w+)?\s+using\s+(?:\(|${NAME}(?:\s+(?:as\s+)?\w+)?\s+on\b)`,
  String.raw`with\s+(?:recursive\s+)?${NAME}(?:\s*\([^)]*\))?\s+as\s*\(\s*(?:select|insert|update|delete)\b`,
  String.raw`(?:create|alter|drop|truncate)\s+${KIND}${OBJECT}\s+${IF_EXISTS}${NAME}\s*(?:[(;,@]|\b${ACTION}\b)`,
  String.raw`(?:grant|deny|revoke)\s+(?:select|insert|update|delete|execute|alter|control|connect|usage|all(?:\s+privileges)?\s+on)\b[^\n]*\s(?:on|to|from)\s`,
  String.raw`if\s+(?:not\s+)?(?:exists\s*\(\s*select|object_id\s*\()`,
  String.raw`backup\s+(?:database|log)\s+${NAME}\s+to\s+(?:disk|url|tape)\b`,
  String.raw`restore\s+(?:(?:database|log)\s+${NAME}\s+(?:from|with)|(?:filelistonly|headeronly|verifyonly)\s+from)\b`,
  String.raw`declare\s+@\w+`,
  String.raw`exec(?:ute)?\s+(?:\(?@|\[|dbo\.|(?:\w+\.)*(?:sp|xp|usp)_|[\w.]+\s+@\w)`,
  String.raw`(?:sp|xp)_\w+`,
  String.raw`use\s+\[[^\]\n]+\]`,
  String.raw`set\s+(?:nocount|xact_abort|ansi_\w+|quoted_identifier|identity_insert|statistics|transaction\s+isolation)\b`,
  String.raw`(?:begin|commit|rollback)\s+tran(?:saction)?\b`,
  String.raw`dbcc\s+\w+|waitfor\s+(?:delay|time)\b|update\s+statistics\b`,
  String.raw`show\s+(?:databases|(?:full\s+)?(?:tables|processlist|columns)|create\s+table)\s*(?:;|$|\b(?:from|in|like)\s+['"\`\w]+\s*(?:;|$))`,
  String.raw`explain\s+(?:analyze\s+)?(?:select|insert|update|delete)\b`,
];
const anyStatement = new RegExp(String.raw`^\s*(?:${statements.join("|")})`, "im");

/** Statements that end after a name, such as "DROP TABLE users", also look like a note's title,
 * such as "Create user guide". So the keywords must be all capitals or all small letters. */
const shortStatement = /^\s*(?:(?:CREATE|ALTER|DROP|TRUNCATE) (?:[A-Z]+ )*(?:DATABASE|TABLE|VIEW|INDEX|PROC|PROCEDURE|FUNCTION|TRIGGER|SCHEMA|LOGIN|USER|ROLE) |USE \w+;?\s*$|(?:drop|truncate) (?:database|table|view|index|procedure|function|trigger|schema) [\w.]+\s*$)/m;

/** Signs of SQL Server, whose SQL has its own colours in the editor. */
const sqlServer = [
  /\b(?:database|table|from|join|into|update|use|exec|proc|procedure|view|index|on|login|user|schema) \[[^\]\n]+\]|\]\.\[|\bdbo\.|\bsys\.\w+/i,
  /^\s*GO\s*$|@@\w+|^\s*(?:sp|xp)_\w+|^\s*exec(?:ute)?\s|^\s*(?:dbcc|waitfor|update\s+statistics|begin\s+tran)\b/im,
  /\bdeclare\s+@\w+\s+(?:as\s+)?\w+|\bselect\s+(?:distinct\s+)?top\b|\b(?:cross|outer) apply\b|\bidentity\s*\(\d/i,
  /\b(?:nolock|rowlock|nvarchar|nonclustered|uniqueidentifier|raiserror|try_convert|object_id|getdate|isnull|scope_identity|nocount|xact_abort|read_committed_snapshot|allow_snapshot_isolation)\b/i,
  /\bwith (?:rollback immediate|no_wait)\b|\bset (?:recovery|single_user|multi_user|compatibility_level)\b|\b(?:to|from) disk\s*=/i,
];

export const isSql = (text: string) => anyStatement.test(text) || shortStatement.test(text);
export const isSqlServer = (text: string) => sqlServer.some((sign) => sign.test(text));
