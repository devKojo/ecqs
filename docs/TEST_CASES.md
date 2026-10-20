# ECQS Test Cases

Manual/functional test cases per feature. Fill in **Test Date**, **Tested By** and **Status** (Pass / Fail / Blocked) when executing.

Limits referenced below come from the code: source file ≤ 200 KB (200,000 chars per editor), ZIP ≤ 10 MB, ≤ 1000 ZIP entries, URL fetch ≤ 300,000 chars, uploads limited to 20/min/user, weights must sum to 1.0 (100%).

## Summary

| Task/Function/Module Name | Test Date | Tested By |
|---|---|---|
| Login (session & route protection) | | |
| Signup | | |
| Signin | | |
| Logout | | |
| Dashboard | | |
| Workspace | | |
| Static Analysis | | |
| Dynamic Analysis | | |
| Code Refactor | | |
| Analysis Result | | |
| Weighting Profiles | | |
| Compare Sources: code comparison | | |
| Compare Sources: code comparison result | | |
| Language Auto-detect | | |
| Code Input: Paste Code | | |
| Code Input: Upload file | | |
| Code Input: Upload zip | | |
| Code Input: Code editor | | |
| Upload from URL | | |
| Workspace History | | |
| Source selection for analysis & refactor actions | | |
| Table counts | | |
| Deprecated and insecure API findings | | |
| Responsive layout (phone, tablet, desktop) | | |
| Documentation pages | | |

---

## 1. Login (session & route protection)

| ID | Scenario | Steps | Expected Result | Status |
|---|---|---|---|---|
| LGN-01 | Unauthenticated access to protected page | Open `/dashboard` (or `/workspace/compare`) while logged out | Redirected to `/login?redirect=<original path>` | |
| LGN-02 | Redirect after login | From LGN-01, sign in successfully | User lands on the originally requested page | |
| LGN-03 | Session persists on refresh | Sign in, refresh the browser | User remains authenticated; no redirect to login | |
| LGN-04 | Expired/invalid token | Tamper with or expire the stored token, trigger any API call | API returns 401, session is cleared, user sent to login | |
| LGN-05 | API without token | `POST /workspace/static-analysis` with no `Authorization` header | 401 Unauthorized | |
| LGN-06 | Authenticated user visits /login | Sign in, then open `/login` | Behaviour is sensible (redirect to dashboard or form shown) and does not break session | |

## 2. Signup

| ID | Scenario | Steps | Expected Result | Status |
|---|---|---|---|---|
| SGN-01 | Successful registration | Enter valid full name, unique email, strong password, matching confirm, tick terms; submit | Account created, user authenticated and taken into the app | |
| SGN-02 | Empty full name | Leave Full Name blank; submit | Error "Full name is required" | |
| SGN-03 | Full name with digits/symbols | Enter `John3` or `Jo-hn` | Error "Full name may contain alphabetic characters only" | |
| SGN-04 | Full name multi-part | Enter `Mary Jane Watson` | Accepted | |
| SGN-05 | Full name with double spaces / leading space | `Mary  Jane` | Double space rejected; surrounding whitespace trimmed | |
| SGN-06 | Invalid email | `name@` / `name.com` | Rejected with validation error | |
| SGN-07 | Duplicate email | Register an email already in use | Request rejected with a clear error message; no second account | |
| SGN-08 | Password < 8 chars | `Ab1!` | Rejected; "At least 8 characters" rule unmet | |
| SGN-09 | Password missing uppercase | `password1!` | Rejected; uppercase rule unmet | |
| SGN-10 | Password missing lowercase | `PASSWORD1!` | Rejected; lowercase rule unmet | |
| SGN-11 | Password missing special char | `Password123` | Rejected; special-character rule unmet | |
| SGN-12 | Live password rules/strength meter | Type a password progressively | Each rule flips to met as satisfied; strength bar updates | |
| SGN-13 | Password mismatch | Different Confirm Password | Error "Passwords do not match" | |
| SGN-14 | Terms not accepted | Leave checkbox unticked | Error "You must agree to the Terms of Service and Privacy Policy" | |
| SGN-15 | Password stored hashed | Inspect DB after SGN-01 | Only a hash is stored, never plaintext | |
| SGN-16 | Show/hide password toggle | Click the visibility icon | Password and confirm fields toggle between masked/plain | |

## 3. Signin

| ID | Scenario | Steps | Expected Result | Status |
|---|---|---|---|---|
| SIN-01 | Valid credentials | Enter registered email/password; submit | Authenticated, redirected to dashboard (or `redirect` target) | |
| SIN-02 | Wrong password | Valid email, wrong password | Error shown (e.g. "Sign in failed"/invalid credentials); no session | |
| SIN-03 | Unknown email | Unregistered email | Same generic error as SIN-02 (no user enumeration) | |
| SIN-04 | Empty fields | Submit blank form | Validation error / submit blocked | |
| SIN-05 | Invalid email format | `abc` in email | Rejected | |
| SIN-06 | Email case-insensitivity | Sign in with different casing of registered email | Behaviour consistent with registration (document result) | |
| SIN-07 | Loading state | Submit with slow network | Button shows loading/disabled; no double submit | |
| SIN-08 | Link to Signup | Click "create account" link | Navigates to `/register` | |

## 4. Logout

| ID | Scenario | Steps | Expected Result | Status |
|---|---|---|---|---|
| LGO-01 | Logout | Click the logout icon in the top bar | Session cleared, redirected to `/login` | |
| LGO-02 | Back button after logout | Press browser Back | Protected page not shown; redirected to login | |
| LGO-03 | Workspace state cleared | Put code in the workspace, log out, log in as same/other user | Workspace editors and results are empty (sessionStorage cleared) | |
| LGO-04 | Token invalidated client-side | After logout, inspect cookie/storage | Auth token removed | |
| LGO-05 | Protected API after logout | Replay request without token | 401 | |

## 5. Dashboard

| ID | Scenario | Steps | Expected Result | Status |
|---|---|---|---|---|
| DSH-01 | Stat cards | Open `/dashboard` | Total Activity, Repo Analyses, Workspace Runs, Saved Projects, Completed, Avg ECQS Score render with correct counts | |
| DSH-02 | Counts match data | Compare cards with History/Projects data | Numbers match | |
| DSH-03 | Workspace analytics | Run several workspace analyses, open dashboard | Avg/Latest/Best score, runs-last-14-days sparkline, trend chart and kind breakdown reflect the runs | |
| DSH-04 | Auto refresh | Run a workspace analysis in another tab; return to dashboard tab | Dashboard refreshes on tab focus/visibility | |
| DSH-05 | Manual refresh | Click "Refresh dashboard" | Data reloads, no errors | |
| DSH-06 | Deleted runs excluded | Delete a workspace run from History | Dashboard analytics no longer count it | |
| DSH-07 | Empty state (new user) | Log in with a new account | Zeros/empty-state messages, no NaN or broken charts | |
| DSH-08 | Recent analyses table | View table | Date, Project, Status, Score, Actions columns; "View" opens analysis results | |
| DSH-09 | Recent workspace runs | Click "View" on a run | Opens `/workspace/history/:id` | |
| DSH-10 | Navigation links | Click "Open Workspace →" and "Workspace History →" | Navigate to the correct pages | |
| DSH-11 | Data isolation | Compare dashboards of two users | Each sees only own data | |
| DSH-12 | Latest score link | Click "View result" on the Latest Score card | Opens `/workspace/history/:id` of the run that produced that score | |
| DSH-13 | Best score link | Click "View result" and "Open source" on the Best Score card | Result page of the best run; the workspace opens with that run's code and result. Ties go to the most recent run | |
| DSH-14 | Links with no scored runs | New user / no static runs | No links are shown on the score cards; "—" displayed, no errors | |
| DSH-15 | Workspace runs count | Account with more than 10 runs | Table header shows "Showing 10 of N runs" and a "View all N →" link to History | |
| DSH-16 | Touch row actions | View the runs table at phone/tablet width | The "View" action is visible without hovering | |

## 6. Workspace

| ID | Scenario | Steps | Expected Result | Status |
|---|---|---|---|---|
| WSP-01 | Page loads | Open `/workspace/compare` | Two source panels (A/B), input-mode selector, action buttons and supported-languages info shown | |
| WSP-02 | Supported languages | Call `GET /workspace/supported-languages` | Returns the list used by the UI | |
| WSP-03 | State persists across navigation | Enter code, visit History then return | Editors, results and chosen weight profile intact | |
| WSP-04 | State persists across refresh | Enter code, refresh | State restored from sessionStorage | |
| WSP-05 | Clear workspace | Use clear action | Sources and results emptied; weight profile retained | |
| WSP-06 | Switch input modes | Switch between Paste / File / ZIP / URL | Each mode shows its UI; existing code is not lost unexpectedly | |
| WSP-07 | Result clearing on edit | Run analysis, then type in / paste into / replace that source | That side's result, editor markers and any error disappear immediately; the other side's result stays | |
| WSP-08 | Theme toggle | Toggle light/dark | Workspace, editors and charts remain legible | |
| WSP-09 | Responsive layout | Narrow the window | Layout remains usable | |
| WSP-10 | Code > 200,000 chars | Submit analysis with oversize code | Request rejected (400) with clear message | |
| WSP-11 | Clear on paste/upload/URL/ZIP | Run analysis, then load new content into the same side by paste, file, ZIP or URL | That side's results are cleared in every case | |
| WSP-12 | Clear on language change | Run analysis, then change the manual language of that side | That side's results are cleared | |
| WSP-13 | Comparison cleared by either side | Run Compare, then edit Source A or Source B | Comparison result is removed and the drawer closes if nothing else is in it | |
| WSP-14 | Refactor suggestion survives its own edits | Generate a refactor, use Resolve in Editor, Accept/Keep, Undo/Redo | Static/dynamic/comparison results are cleared, but the suggestion stays | |
| WSP-15 | Editing the other side | Generate a refactor for A, then edit B | The refactor suggestion for A stays; editing A clears it | |
| WSP-16 | Restore does not clear | Run analysis, refresh the page; open a saved run from History | Code and results are both restored (nothing is cleared) | |
| WSP-17 | Cleared results stay in History | Run analysis, edit the code | The earlier run is still listed in History and can be reopened | |

## 7. Static Analysis

| ID | Scenario | Steps | Expected Result | Status |
|---|---|---|---|---|
| STA-01 | Analyse valid JS/TS | Paste valid code in A, run Static Analysis | Report with overall ECQS score, component scores and findings | |
| STA-02 | Each supported language | Run for Python, Java, Go, C#, etc. | Analysis completes; language-appropriate signals | |
| STA-03 | Empty source | Run with empty editor | Action disabled or validation error; no request with empty code | |
| STA-04 | Syntax-error code | Run on code that does not parse | Handled gracefully (error or reduced signals), no crash | |
| STA-05 | Unsupported language | Pin a language with no analyser | Clear message/neutral default scoring | |
| STA-06 | Weight profile applied | Select a custom profile, re-run | Score changes per weights; profile referenced in result | |
| STA-07 | Result saved to history | Run analysis | A "static" run appears in Workspace History | |
| STA-08 | Loading and error states | Simulate slow/failed API | Spinner shown; error toast/terminal on failure; UI recoverable | |
| STA-09 | Both sources | Run on A and on B | Results stored per side without overwriting | |
| STA-10 | Security findings | Paste code with e.g. `eval`/hardcoded secret | Security findings reported | |

## 8. Dynamic Analysis

| ID | Scenario | Steps | Expected Result | Status |
|---|---|---|---|---|
| DYN-01 | Run on runnable code | Paste executable snippet, run Dynamic Analysis | Sandbox executes, runtime result/output and metrics shown | |
| DYN-02 | Runtime error | Code that throws | Error captured and displayed (terminal), app stays responsive | |
| DYN-03 | Infinite loop / long run | Code with `while(true){}` | Execution times out and is reported; no hang | |
| DYN-04 | Sandbox isolation | Code attempting file/network access | Blocked/contained by sandbox | |
| DYN-05 | Empty source | Run with empty code | Blocked with validation | |
| DYN-06 | Unsupported language | Run on a language without a runner | Clear message | |
| DYN-07 | Result saved | Run | "dynamic" run appears in History | |
| DYN-08 | Sandbox unavailable | Docker/sandbox down | Friendly error, no crash | |

## 9. Code Refactor

| ID | Scenario | Steps | Expected Result | Status |
|---|---|---|---|---|
| RFC-01 | Generate suggestions | Paste code with issues, click Refactor | AI suggestions listed as cards with before/after | |
| RFC-02 | Multi-issue refactor | Code with several issues | Multiple suggestions returned | |
| RFC-03 | Refactor slider | Move RefactorSlider across intensity | Output reflects the chosen level | |
| RFC-04 | Apply suggestion | Accept a suggestion | Code in editor updated; conflict markers handled | |
| RFC-05 | Conflict markers | Insert/resolve conflict markers | `insertConflictMarkers` / `resolveConflictMarkers` produce correct merge text | |
| RFC-06 | Reject suggestion | Dismiss a card | Code unchanged | |
| RFC-07 | Refactor requires filename | Call API without `filename` | 400 validation error | |
| RFC-08 | Already clean code | Refactor well-written code | Returns no/minimal suggestions without error | |
| RFC-09 | AI failure | Make AI provider fail | Error shown; no partial/corrupt change | |
| RFC-10 | Result saved | Run refactor | "refactor" run in History | |
| RFC-11 | Copy refactored code | Use copy button | Code copied to clipboard | |

## 10. Analysis Result

Applies to repository analysis results (`/analyses/:id/results`, `/status`, `/report`) and workspace static results.

| ID | Scenario | Steps | Expected Result | Status |
|---|---|---|---|---|
| ARS-01 | Overall score | Open a completed result | ECQS score 0–100 displayed | |
| ARS-02 | Capability radar chart | View chart | Axes for each component (maintainability, AI-suitability, security, testing, documentation, performance/architecture) render correctly | |
| ARS-03 | Static report | Open StaticAnalysisReport | Findings grouped, severity shown, file/line references | |
| ARS-04 | Status page progress | Start an analysis, open `/status` | Progress states updated until completion, then link to results | |
| ARS-05 | Failed analysis | Trigger failing analysis | Failure state with reason shown | |
| ARS-06 | Export PDF | Click export on the report | PDF downloads with charts, scores and findings intact | |
| ARS-07 | Score trend | View history of a project's scores | Trend chart plots scores over time | |
| ARS-08 | Access control | Open another user's analysis URL | 403/404, no data leaked | |
| ARS-09 | Invalid id | Open `/analyses/does-not-exist/results` | Not-found message, no crash | |
| ARS-10 | Scores consistent with weights | Change weight profile, re-run | Overall = weighted sum of components | |

## 11. Weighting Profiles

| ID | Scenario | Steps | Expected Result | Status |
|---|---|---|---|---|
| WGT-01 | List profiles | Open Settings → Weight Profiles | Existing profiles listed, default marked "Default" | |
| WGT-02 | Create valid profile | Name + weights totalling 100% → Save | Profile created and listed | |
| WGT-03 | Total ≠ 100% | Weights total 90% or 110% | Red "weights must sum to 100%" message; Save disabled | |
| WGT-04 | Empty name | Valid weights, blank name | Save disabled | |
| WGT-05 | Name > 100 chars / description > 500 | Enter oversize values | Rejected | |
| WGT-06 | Weight out of range | API call with weight `-0.1` or `1.5` | 400 validation error | |
| WGT-07 | API sum check | `POST /weight-profiles` with weights summing to 0.9 | 400 "weights must sum to 1.0" | |
| WGT-08 | Edit profile | Edit name/weights, save | Changes persisted | |
| WGT-09 | Set as default | Click "Set as default" on another profile | Only one profile is default | |
| WGT-10 | Delete profile | Delete non-default profile, confirm | Removed from list | |
| WGT-11 | Delete default | Check default row | Delete not offered for default profile | |
| WGT-12 | Profile used in analysis | Select profile in workspace, run static/compare | Score computed with that profile | |
| WGT-13 | Isolation | Log in as another user | Cannot see or modify first user's profiles | |
| WGT-14 | Profile deleted while selected | Delete a profile selected in the workspace | Workspace falls back to default without error | |
| WGT-15 | One column per weight | Open Settings → Weight Profiles (tablet/desktop) | Columns Name, MS, AIS, SS, TS, DS, PS, Total, Actions; each weight in its own cell; headers show the full name on hover | |
| WGT-16 | Total column | Compare Total for each profile | Each total reads 100%; a profile off 100% is highlighted | |
| WGT-17 | Fractional weights | Create a profile with 12.5% | Shown as 12.5% (not rounded); Edit shows 12.5 | |
| WGT-18 | Phone layout | View at phone width | Each profile is a card with the six weights in a grid, total and actions | |
| WGT-19 | Profile count | Create/delete profiles | "N profiles" count updates | |

## 12. Compare Sources: code comparison

| ID | Scenario | Steps | Expected Result | Status |
|---|---|---|---|---|
| CMP-01 | Compare two snippets | Code in A and B, click Compare | Comparison runs and result is shown | |
| CMP-02 | One source empty | Only A filled | Compare blocked with message | |
| CMP-03 | Different languages | A is Python, B is JS | Each analysed with its own language; comparison still produced | |
| CMP-04 | Identical sources | Same code in both | Scores equal; no "winner" | |
| CMP-05 | Weight profile | Choose profile, compare | Same profile applied to both sources | |
| CMP-06 | Filename required | API call missing `filename` in a source | 400 | |
| CMP-07 | Mixed input modes | A pasted, B uploaded | Works | |
| CMP-08 | Loading / error | Slow or failing API | Loading indicator; error handled | |
| CMP-09 | Saved to history | Compare | "compare" run in History with both sources | |

## 13. Compare Sources: code comparison result

| ID | Scenario | Steps | Expected Result | Status |
|---|---|---|---|---|
| CMR-01 | Side-by-side scores | View result | Overall and per-component scores for A and B shown | |
| CMR-02 | Winner / delta | A scores higher | Higher side highlighted; differences accurate | |
| CMR-03 | Radar overlay | View chart | Both sources plotted distinctly with legend | |
| CMR-04 | Findings per side | Expand details | Findings listed per source | |
| CMR-05 | Reload from history | Open a compare run in History, "Open in workspace" | Result and both sources restored exactly | |
| CMR-06 | Export | Export result as PDF (if available) | Content matches screen | |
| CMR-07 | Result reset | Clear workspace | Result removed | |

## 14. Language Auto-detect

| ID | Scenario | Steps | Expected Result | Status |
|---|---|---|---|---|
| LAD-01 | Detect by extension | Upload `a.py`, `b.ts`, `c.go`, `d.rs`, `e.rb`, `f.php` | Language set from extension map | |
| LAD-02 | Extension aliases | `.mjs`, `.cjs`, `.tsx`, `.hpp`, `.cc`, `.htm` | Mapped to javascript/typescript/cpp/xml | |
| LAD-03 | Detect pasted JS | `function add(a,b){return a+b;}` | javascript (not CSS) | |
| LAD-04 | Detect TypeScript | `interface A { x: string }` | typescript | |
| LAD-05 | Java vs C# | Snippet with `System.out.println`; snippet with `Console.WriteLine` | java; csharp respectively | |
| LAD-06 | Java without println | Class throwing `IllegalArgumentException` | java | |
| LAD-07 | C++ marker | `std::vector<int>` or `template<typename T>` | cpp | |
| LAD-08 | Python / PHP | `def f():` ; `<?php` tag | python; php | |
| LAD-09 | Manual override | Choose a language manually | Manual value wins and stays pinned on edit | |
| LAD-10 | Reset to auto | Clear the manual selection | Auto-detect resumes | |
| LAD-11 | Ambiguous/short text | `hello world` | Falls back gracefully (no crash; plain/unknown) | |
| LAD-12 | Detection on edit | Change pasted code from Python to Go | Detected language updates | |
| LAD-13 | History restore pins language | Load a saved run | Language pinned to saved value | |

## 15. Code Input: Paste Code

| ID | Scenario | Steps | Expected Result | Status |
|---|---|---|---|---|
| PST-01 | Paste into editor | Paste code in A | Code appears, language detected | |
| PST-02 | Paste indicator | Paste | Paste indicator/decoration shown | |
| PST-03 | Auto-switch mode | While in File/ZIP/URL mode, paste into an editor | Input mode switches to "Paste Code" | |
| PST-04 | Large paste | Paste ~200,000 chars | Accepted; > 200,000 flagged or rejected | |
| PST-05 | Special characters | Paste Unicode/emoji/tabs/CRLF | Content preserved | |
| PST-06 | Paste into B independently | Paste into B | A unaffected | |
| PST-07 | Undo | Ctrl+Z after paste | Paste reverted | |

## 16. Code Input: Upload file

| ID | Scenario | Steps | Expected Result | Status |
|---|---|---|---|---|
| UPF-01 | Upload via picker | File mode → choose `.js` file | Content loaded into editor, filename and language set | |
| UPF-02 | Drag and drop | Drop a file on FileDropZone | Same as UPF-01 | |
| UPF-03 | File > 200 KB | Upload 250 KB source | Rejected: "…Source files can be at most 200 KB…" | |
| UPF-04 | Unsupported/binary file | Upload `.png`/`.exe` | Rejected as not text/unsupported | |
| UPF-05 | Empty file | Upload 0-byte file | Handled with clear message | |
| UPF-06 | Multiple files at once | Select/drop two files | Only one accepted (server `files: 1`) or per UI rule | |
| UPF-07 | Non-UTF8 encoding | Upload UTF-16/Latin-1 text | Decoded correctly or clear error | |
| UPF-08 | Upload progress | Large file | Progress indicator shown | |
| UPF-09 | Stored in S3 | After upload | Object exists in bucket; key returned | |
| UPF-10 | Rate limit | 21 uploads in a minute | 21st returns 429 | |
| UPF-11 | Unauthenticated | Upload without token | 401 | |
| UPF-12 | S3 failure | Make S3 unreachable | Friendly error, UI recoverable | |
| UPF-13 | Replace existing content | Upload over existing code | Editor content replaced as designed | |

## 17. Code Input: Upload zip

| ID | Scenario | Steps | Expected Result | Status |
|---|---|---|---|---|
| UPZ-01 | Upload valid ZIP | ZIP mode → choose ZIP of source files | ZipPickerModal lists text files | |
| UPZ-02 | Pick one file | Select one entry, confirm | Content loaded into target editor | |
| UPZ-03 | Pick two files | Select entries for A and B (max 4 paths per read) | Both loaded | |
| UPZ-04 | ZIP > 10 MB | Upload 12 MB ZIP | Rejected with size message | |
| UPZ-05 | Invalid/corrupt ZIP | Rename a `.txt` to `.zip` | Rejected ("invalid ZIP") | |
| UPZ-06 | Unsupported entries skipped | ZIP containing images/binaries | Listed under skipped: "Unsupported file type" | |
| UPZ-07 | Large entries skipped | Entry > 200 KB | Skipped: "Larger than 200 KB" | |
| UPZ-08 | > 1000 entries | ZIP with 1500 files | Listing truncated and flagged | |
| UPZ-09 | Nested folders | ZIP with subfolders | Paths shown with folders; selectable | |
| UPZ-10 | Zip-slip path | ZIP entry `../../evil.js` | Path normalised/rejected; nothing written outside | |
| UPZ-11 | Entry not found | `POST /uploads/read` with missing path | 404-style error | |
| UPZ-12 | Cancel modal | Close picker | Nothing loaded, state unchanged | |
| UPZ-13 | Empty ZIP | ZIP with no text files | Message that no supported files were found | |

## 18. Code Input: Code editor

| ID | Scenario | Steps | Expected Result | Status |
|---|---|---|---|---|
| EDT-01 | Typing | Type code | Characters entered, line numbers shown | |
| EDT-02 | Syntax highlighting | Set language | Highlighting matches language | |
| EDT-03 | Highlighting follows language change | Change manual language | Highlighting updates | |
| EDT-04 | Editing shortcuts | Tab indent, Ctrl+Z/Y, Ctrl+F, select-all | Standard CodeMirror behaviour | |
| EDT-05 | Theme | Toggle theme | Editor theme switches | |
| EDT-06 | Resize | Drag resize handle | Panel resizes within limits | |
| EDT-07 | Filename editing | Change filename | Used in analysis/refactor requests | |
| EDT-08 | Two editors independent | Edit A then B | No cross-effects | |
| EDT-09 | Large content performance | 200,000 chars | Remains responsive | |
| EDT-10 | Read-only/diff view | Open conflict markers | Markers decorated distinctly | |
| EDT-11 | Copy | Use copy action | Content copied | |

## 19. Upload from URL

| ID | Scenario | Steps | Expected Result | Status |
|---|---|---|---|---|
| URL-01 | Valid raw URL | URL mode → raw GitHub file URL → Fetch | Content loaded, filename and language derived | |
| URL-02 | GitHub blob URL | Use `github.com/.../blob/...` URL | Resolved to raw content (or clear guidance) | |
| URL-03 | Invalid URL | `not a url` | 400 validation error | |
| URL-04 | Non-http(s) | `ftp://…` / `file:///etc/passwd` | Rejected "Only http(s) URLs are allowed" | |
| URL-05 | Private/loopback (SSRF) | `http://localhost`, `http://127.0.0.1`, `http://10.0.0.1`, `http://192.168.1.1`, `http://172.16.0.1` | Rejected "URL resolves to a private or reserved address" | |
| URL-06 | Unresolvable host | `https://no-such-host.invalid/a.js` | "Could not resolve host" | |
| URL-07 | 404 / private repo | URL to missing/private file | Message explaining 404 may mean private repo | |
| URL-08 | Other HTTP errors | URL returning 500 | "Request failed with status 500" | |
| URL-09 | Oversize content | URL > 300,000 chars | "File is too large" / truncated per design | |
| URL-10 | Redirect to private host | Public URL redirecting to internal IP | Blocked | |
| URL-11 | Separate URL per side | Different URLs for A and B | Each loaded independently (`urlA`, `urlB`) | |
| URL-12 | Unauthenticated | Call `/fetch-source` without token | 401 | |

## 20. Workspace History

| ID | Scenario | Steps | Expected Result | Status |
|---|---|---|---|---|
| HST-01 | List runs | Open `/workspace/history` | Runs listed newest first with kind, filename, date | |
| HST-02 | Filter by kind | Filter static/dynamic/compare/refactor | Only matching runs shown | |
| HST-03 | View run | Click a run | Detail page shows sources and result | |
| HST-04 | Open in workspace | Load run into workspace | Sources, language, and result restored in editors (paste mode) | |
| HST-05 | Delete (soft) | Delete a run | Removed from list; toast with Undo | |
| HST-06 | Undo delete | Click Undo in toast | Run restored to list | |
| HST-07 | Show deleted | Toggle "show deleted" | Deleted runs visible | |
| HST-08 | Restore deleted | Restore from deleted view | Returns to live list | |
| HST-09 | Permanent delete | Purge a deleted run, confirm | Run removed permanently | |
| HST-10 | Analytics endpoint | `GET /workspace-history/analytics` | Returns analytics (not treated as run id) | |
| HST-11 | Pagination | Create 31+ runs, open History | Rows are paged (25 by default) with numbered pages, a rows-per-page selector and "Showing 1–25 of N runs" | |
| HST-12 | Isolation | Request another user's run id | 404/403 | |
| HST-13 | Empty state | New user | Empty-state message | |
| HST-14 | Auth required | No token | 401 | |
| HST-15 | Total count | Open History | Count badge and footer show the same total ("31 runs" / "of 31 runs") | |
| HST-16 | Page navigation | Click page 2, Next, Previous, a page number | Correct rows and range ("Showing 26–31 of 31 runs"); current page highlighted; Prev/Next disabled at the ends | |
| HST-17 | Rows per page | Change to 10 / 50 / 100 | List reloads from page 1 with the new size; page count updates | |
| HST-18 | URL state | Go to page 2 with a filter, refresh, copy the link to another tab | Same page, size and filter are restored from `?page=&size=&kind=&deleted=` | |
| HST-19 | Stale page | Open `?page=99` | Lands on the real last page, no error | |
| HST-20 | Delete last row of last page | Delete the only row on the last page | Moves back to the previous page; counts update; Undo restores the run | |
| HST-21 | Filter counts | Open the type filter | Options show counts ("Static Analysis (28)"); selecting one resets to page 1 and the count reads "N of …" correctly | |
| HST-22 | Deleted view | Switch to Recently deleted | Count and pagination apply to deleted runs; filter counts are hidden | |
| HST-23 | Paged API | `GET /workspace-history/page?pageSize=7` | 400; page 0 → 400; valid request returns `items`, `total`, `page`, `pageSize`, `totalPages` | |
| HST-24 | Phone layout | View at phone width | Runs shown as cards with Open in workspace / View / Delete | |

## 21. Source selection for analysis & refactor actions

| ID | Scenario | Steps | Expected Result | Status |
|---|---|---|---|---|
| SSL-01 | Analyse Source A only | Click Static Analysis on A | Only A analysed; B untouched | |
| SSL-02 | Analyse Source B only | Click Static Analysis on B | Only B analysed | |
| SSL-03 | Dynamic per source | Run Dynamic on A, then B | Results stored per side | |
| SSL-04 | Refactor side selection | Change refactor side to B, run | Refactor uses B's code and filename | |
| SSL-05 | Default selection | Fresh workspace | Refactor side defaults to A | |
| SSL-06 | Selected source empty | Select side with no code | Action disabled/validation message | |
| SSL-07 | Selection persists | Change side, navigate away and back | Selection retained | |
| SSL-08 | Selection reset on clear | Clear workspace | Refactor side returns to A | |
| SSL-09 | Results labelled by source | Run on both | Results titled "Source A"/"Source B" | |
| SSL-10 | Compare uses both | Click Compare | Uses A and B regardless of single-side selection | |

## 22. Table counts

| ID | Scenario | Steps | Expected Result | Status |
|---|---|---|---|---|
| CNT-01 | History | Open `/workspace/history` | Count badge next to the filters and "Showing x–y of N" in the footer | |
| CNT-02 | Dashboard runs table | Open dashboard | "Showing 10 of N runs" (or "N runs" when all are shown) | |
| CNT-03 | Weight profiles | Open Weight Profiles | "N profiles" badge | |
| CNT-04 | Static report: security | Open a static result | Security section header shows "N findings" (OWASP + secrets + dependencies + API hazards) | |
| CNT-05 | Static report: ESLint | Open a static result for JS/TS | Header shows "N findings" with "E errors · W warnings" | |
| CNT-06 | Project submissions / admin lists | Open a project, Users and All Analyses pages | Each table shows its count | |
| CNT-07 | Singular wording | A list with exactly one item | "1 run" / "1 profile" / "1 finding" | |
| CNT-08 | Empty list | A list with no items | Empty-state message; no misleading count | |
| CNT-09 | Filtered findings | Filter API hazards by category | "x of N findings match" | |

## 23. Deprecated and insecure API findings

| ID | Scenario | Steps | Expected Result | Status |
|---|---|---|---|---|
| SEC-01 | Removed API (JS) | Run static on `crypto.createCipher("aes192","pw")` | HIGH "Weak crypto" finding, CWE-327, deprecated since / removed in versions, replacement `crypto.createCipheriv()` | |
| SEC-02 | Deprecated constructor (JS) | `new Buffer("x")` | MEDIUM "Deprecated" finding (DEP0005) with `Buffer.from()` / `Buffer.alloc()` | |
| SEC-03 | Deprecated function (JS) | `fs.exists("/tmp/a", cb)` | LOW "Deprecated" finding (DEP0034) | |
| SEC-04 | Weak PRNG with secret name | `const token = Math.random()` | MEDIUM "Insecure API" finding marked "needs review" | |
| SEC-05 | No false positive | `const x = Math.random()` (no secret-like name) | No finding | |
| SEC-06 | Python | `datetime.utcnow()`, `hashlib.md5(...)`, `requests.get(u, verify=False)`, `tempfile.mktemp()` | One finding each with the right severity, CWE and replacement | |
| SEC-07 | Java | `Thread.stop()`, `new Integer(1)`, `MessageDigest.getInstance("MD5")` | Findings reported | |
| SEC-08 | Go | `ioutil.ReadAll`, `InsecureSkipVerify: true` | Findings reported | |
| SEC-09 | C/C++ | `gets(buf)`, `strcpy`, `sprintf`, `std::auto_ptr` | Findings reported, unsafe-memory category | |
| SEC-10 | C# | `new BinaryFormatter()`, `MD5.Create()` | Findings reported | |
| SEC-11 | Clean code | A snippet with none of the above | "No … Deprecated/Insecure APIs Detected" state; no hazards list | |
| SEC-12 | Editor markers | Run static on SEC-01 code | Squiggle on the offending line with the finding title and fix; cleared when the code is edited | |
| SEC-13 | Category filter | Run on code with several categories; click a category chip | List narrows; count reads "x of N findings match"; "All" restores | |
| SEC-14 | Score effect | Compare the Security score with and without a HIGH finding | Security score drops (a HIGH finding lowers it by about 2.5 points); `apiHazardPenalty` appears in the breakdown | |
| SEC-15 | Saved run | Open the run from History | Hazards section shown with the same findings | |
| SEC-16 | Repo analysis | Analyse a repo containing hazards (flag on) | `apiHazardPenalty` metric stored; Security score reflects it | |
| SEC-17 | No double counting | Code with `shell=True` / `Runtime.exec` | Reported once (by the OWASP scanner), not also as an API hazard | |

## 24. Responsive layout (phone, tablet, desktop)

Test at 360 px, 390 px, 768 px, 820 px, 1023 px and 1280 px.

| ID | Scenario | Steps | Expected Result | Status |
|---|---|---|---|---|
| RSP-01 | Navigation | Open any signed-in page below 1024 px | Hamburger button; sidebar opens as a drawer with all main links and closes on navigation | |
| RSP-02 | Desktop | Open at 1280 px | Permanent sidebar and top navigation; unchanged from before | |
| RSP-03 | No horizontal scroll | Visit dashboard, workspace, history, history detail, weight profiles, docs, login, register at each width | The page never scrolls sideways | |
| RSP-04 | Workspace editors | Open the workspace below 1024 px | Editors stacked; action buttons wrap and are all reachable; the compare button explains when disabled | |
| RSP-05 | Results drawer | Run Compare/Refactor below 1024 px | Drawer is full width; can be closed; the page behind stays usable after closing | |
| RSP-06 | Drawer resize by touch | Drag the drawer handle with touch/pen at 1024 px+ | Width changes (pointer events) | |
| RSP-07 | Tables | History and weight profiles at phone width | Cards instead of tables; admin/project tables scroll inside their own container | |
| RSP-08 | Dashboard | Dashboard at each width | Stat cards reflow; charts fit; row actions visible without hover | |
| RSP-09 | Forms and modals | Weight profile form, confirm dialogs, language selector | Fit the screen; no clipped buttons | |
| RSP-10 | Docs page | `/docs` at phone width | Contents disclosure, scrollable tables/diagrams, search usable | |
| RSP-11 | Toasts | Trigger a toast at each width | Visible, not covered by the action bar | |
| RSP-12 | Virtual keyboard | Focus an editor/input on a phone | Layout follows the visible viewport (dvh) | |
| RSP-13 | Tap targets | Primary buttons and links on phone | At least 40 px high | |

## 25. Documentation pages

| ID | Scenario | Steps | Expected Result | Status |
|---|---|---|---|---|
| DOC-01 | Platform page | Open `/docs` | Technical documentation with contents, search and diagrams; no Repo Analysis chapter | |
| DOC-02 | Repo Analysis page | Open `/docs/repo-analysis` (or the tab) | Separate page with the pipeline, sampling, repo-only signals, indices, API and limits; banner says it is not in this release | |
| DOC-03 | Switching pages | Use the Platform / Repo Analysis tabs | Active tab is highlighted; title and contents change | |
| DOC-04 | Cross-page links | Click a link to the other page, including a section link | Opens the other page at that section | |
| DOC-05 | Copy formula | Hover a block formula, click the copy button | LaTeX source is on the clipboard and a toast confirms | |
| DOC-06 | Copy inline formula | Click an inline formula | LaTeX source is copied; selecting text instead does not copy | |
| DOC-07 | Copy diagram source | Hover a diagram, click Source | Mermaid source is copied | |
| DOC-08 | Copy diagram SVG | Click SVG on a drawn diagram | SVG markup is copied | |
| DOC-09 | Touch devices | View on a phone | Copy buttons are visible without hover | |
| DOC-10 | Export PDF | Click Export PDF on `/docs` | Progress shows chapter by chapter; an A4 PDF downloads with title, version, page numbers, tables, formulas and diagrams readable | |
| DOC-11 | Export in dark theme | Export while the dark theme is active | PDF is light and diagrams have dark text on a light background | |
| DOC-12 | Export Repo Analysis | Click Export PDF on `/docs/repo-analysis` | A separate PDF downloads | |
| DOC-13 | Export failure | Make the export fail (e.g. block the library) | An error toast appears and the button recovers | |

