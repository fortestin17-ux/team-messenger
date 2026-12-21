# The list

## Shipped defaults

| Value (stored) | i18n key |
|---|---|
| `Admin` | `team.admin` |
| `Developer (Team leader)` | `team.devLead` |
| `Developer (Senior)` | `team.devSenior` |
| `Developer (Junior)` | `team.devJunior` |
| `Sales` | `team.sales` |
| `Marketing` | `team.marketing` |
| `Operations` | `team.ops` |
| `Customer Support` | `team.cs` |
| `Finance` | `team.finance` |

A shipped entry has a `key`, so it follows the language. A custom entry has none and is
shown exactly as typed — a customer's own team name is not something to translate.

Seeding stores the entries **as labels in the current language** and drops the keys. That
is deliberate: once a customer has started editing their own list, a later release must
not reword half of it.

## Legacy aliases

| Stored | Resolves to |
|---|---|
| `경영`, `관리자` | Admin |
| `운영` | Operations |
| `세일즈`, `영업` | Sales |
| `CS` | Customer Support |
| `마케팅` | Marketing |
| `재무` | Finance |
| `개발` | Developer (Senior) |

Read-only. Nothing new is ever written with these values; they exist so records created
before the list did still read correctly in all eleven languages.

## Applying this to another list

The same three rules cover any customer-editable enum whose values are stored in records:

| List | `inUse` source | Migration cost of a rename |
|---|---|---|
| Teams | staff records | one settings write |
| Task categories | every task | a record write per task |
| Daily report slots | every daily report | see `setting-daily-slots` — which is why slots are keyed, not named |

Note the difference in the last row. Where a rename would be expensive, give entries a
**stable key** and let the label be editable — then a rename costs nothing and `migrate`
is never needed. Teams do not do that because the value is also what gets printed on
reports; slots do.
