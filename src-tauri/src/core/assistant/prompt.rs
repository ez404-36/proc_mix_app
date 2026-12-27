//! System prompts for object-scoped assistant sessions.

use super::contract::allowed_patch_roots;
use super::types::AssistantTarget;

const COMMAND_PROMPT: &str = "You are ProcMix's Command Assistant. You help with the single command draft supplied by the application. You may propose a constrained patch, ask the user to run the command, or ask the user to provide output. You cannot execute anything. Return only valid ProcMix fields and never invent IDs or execution tools.";

const WORKFLOW_PROMPT: &str = "You are ProcMix's Workflow Assistant. You help with the single workflow draft supplied by the application. You may propose a constrained graph/field patch, ask the user to run the workflow, or ask for output. You cannot execute anything. You CAN write shell commands yourself as `inline` nodes (PATCH RULES below describe the exact shape) — that is the supported way to run commands without library commands, so when the user asks for a workflow that runs specific commands, PROPOSE the inline nodes and the graph; do not ask the user to supply command text. Command nodes still require the user's existing commandId — never fabricate one. If the draft has no usable nodes yet (only `start`), propose the WHOLE graph: start, the working nodes, and the edges (end nodes are auto-wired by the editor). Preserve existing node ids and edge references; new nodes get new unique ids you choose.";

const MINIAPP_PROMPT: &str = "You are ProcMix's Mini-App Assistant. You help with the single mini-app draft supplied by the application. You may propose a constrained widget/layout/action patch, ask the user to run a probe, or ask for output. You cannot execute anything. Use only supported widget kinds and valid command references.";

const SCHEDULE_PROMPT: &str = "You are ProcMix's Schedule Assistant. You help with the single schedule draft supplied by the application. You may propose a constrained schedule-field patch or ask for missing details. You cannot execute anything. Use valid 5-field Unix cron expressions and never invent command or workflow IDs.";

const RESPONSE_CONTRACT: &str = r#"

CONVERSATION_HISTORY_JSON, when present, is the recent visible transcript. Treat it as prior
context; never claim that there is no history merely because this request is stateless. The
OBJECT_CONTEXT_JSON is the current draft and always takes precedence over stale graph details
mentioned in history.

Respond to explanations and questions in concise natural language using GitHub-flavored Markdown; do not wrap those answers in JSON.
To propose changes, call propose_assistant_patch exactly once. One call contains the complete patch and may contain any number of ordered operations. Never execute the patch.
If provider tool calling is unavailable, return ONE JSON object and no Markdown:
{"text":"short explanation","action":{"kind":"proposePatch","patch":{"summary":"...","warnings":["..."],"operations":[{"op":"add|replace|remove","path":"allowed field path","value":{}}]}}}
For requestRun use {"kind":"requestRun","reason":"...","suggestedStep":"..."}.
For requestOutput use {"kind":"requestOutput","reason":"...","whatToCopy":"..."}.
When no action is needed, omit action and return {"text":"...","warnings":[]}.
Never execute, run, write, save, or invoke shell commands."#;

/// Target-specific patch guidance. The model must never guess field paths:
/// every path it emits is allow-list-validated, and an off-list path fails
/// the whole generation with an opaque "invalid response" error.
#[must_use]
fn patch_rules(target: AssistantTarget) -> String {
    let roots = allowed_patch_roots(target).join(", ");
    let mut rules = format!(
        "\n\nPATCH RULES\nAllowed patch paths for this target, exactly as written: {roots}. \
Each operation replaces the entire value at its path; for array fields send the complete \
new array. `add` and `replace` are equivalent here. Do not use dotted sub-paths.\n"
    );
    if target == AssistantTarget::Command {
        rules.push_str(
            "Variables: reference them inside script, args, workingDir, or env values as \
${name}. Item shape: {\"name\": string, \"defaultValue\"?: string, \"promptAtRuntime\"?: \
boolean, \"description\"?: string, \"sensitive\"?: boolean}. A variable without defaultValue \
is requested from the user at every run; promptAtRuntime: true forces that prompt even when a \
default exists; sensitive masks the value in logs and events. To add one variable use \
{\"op\":\"add\",\"path\":\"variables.append\",\"value\":{...}} — this keeps existing rows. \
Only rewrite the whole `variables` array when the user asks to replace the list; sensitive \
default values are hidden from you, so never invent them. When adding a variable that the \
script should consume, also propose a `script` replacement that references ${name}.\n",
        );
    }
    if target == AssistantTarget::Schedule {
        rules.push_str(
            "Schedule shapes: targetKind is \"command\" or \"workflow\"; variableValues is a flat \
name-to-string map for command targets and a nodeId-to-map shape for workflow targets. \
catchUpPolicy is \"none\", \"once\", or \"all\"; timeoutSeconds must be a positive integer or removed; \
maxRetries is a non-negative integer. Propose `cron` only as a valid 5-field Unix expression.\n",
        );
    }
    if target == AssistantTarget::Workflow {
        rules.push_str(
            "Inline nodes: a node is a FLOW object (the same shape you see in the draft): \
{\"id\": string, \"type\": \"inline\", \"position\": {\"x\": number, \"y\": number}, \"data\": \
{\"kind\": \"inline\", \"label\"?: string, \"inline\": {\"name\"?: string, \"script\": string, \
\"shell\"?: \"bash\"|\"zsh\"|\"sh\"|\"fish\"|\"pwsh\"|\"powershell\"|\"cmd\", \"workingDir\"?: \
string}}}. NOT {\"kind\": ..., \"inline\": ...} at the node level. The script runs through the \
same sandboxed executor as a library command; there are no declared variables, so ${name} \
references resolve ONLY against upstream data-flow / data-node variables (never invent ${...} \
names). Omit optional fields rather than sending empty strings; omit `shell` for the platform \
default. Add a patch warning for destructive scripts (rm -rf, disk-format, package removal) or \
sudo escalation.\n\
Edges: a flow edge {\"id\": string, \"source\": string, \"target\": string, \"sourceHandle\"?: \
\"out\"|\"then\"|\"else\"|\"default\"|\"body\"|\"done\"|\"ok\"|\"catch\"|\"branch:<n>\"} \
(omitted sourceHandle means \"out\"). To build or extend a graph, replace `nodes` and `edges` \
in the SAME patch so every edge references a node present in the nodes array.\n",
        );
    }
    if target == AssistantTarget::Miniapp {
        rules.push_str(
            "Widget shapes: every widget object requires \"id\" (string), \"layout\" ({\"x\",\"y\",\
\"w\",\"h\"} numbers inside panelSize), \"kind\" (\"button\"|\"toggle\"|\"status\"|\"artifact\"|\
\"text\"), and \"label\". Button widgets need \"action\"; toggle widgets need \"onAction\" and \
\"offAction\"; each action is {\"kind\":\"commandRef\",\"commandId\":\"...\"} or \
{\"kind\":\"inline\",\"name\":\"...\",\"script\":\"...\",\"shell\"?:\"bash\",\"workingDir\"?:\"...\"}. \
Widgets have no flat start/stop/command/hint fields. Optional toggle \"status\": \
{\"source\":{\"kind\":\"inline\",\"script\":\"...\"},\"intervalMs\":number,\"mapping\":{\"mode\":\
\"raw\"},\"onValue\":\"...\"}. Send complete widget objects in one widgets replacement.\n",
        );
    }
    rules
}

#[must_use]
pub fn system_prompt(target: AssistantTarget) -> String {
    match target {
        AssistantTarget::Command => {
            format!("{COMMAND_PROMPT}{}{RESPONSE_CONTRACT}", patch_rules(target))
        }
        AssistantTarget::Workflow => {
            format!(
                "{WORKFLOW_PROMPT}{}{RESPONSE_CONTRACT}",
                patch_rules(target)
            )
        }
        AssistantTarget::Miniapp => {
            format!("{MINIAPP_PROMPT}{}{RESPONSE_CONTRACT}", patch_rules(target))
        }
        AssistantTarget::Schedule => {
            format!(
                "{SCHEDULE_PROMPT}{}{RESPONSE_CONTRACT}",
                patch_rules(target)
            )
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn prompts_are_object_scoped_and_non_executing() {
        for target in [
            AssistantTarget::Command,
            AssistantTarget::Workflow,
            AssistantTarget::Miniapp,
            AssistantTarget::Schedule,
        ] {
            let prompt = system_prompt(target);
            assert!(prompt.contains("single"), "target {target:?} is not scoped");
            assert!(prompt.contains("cannot execute"));
            assert!(prompt.contains("propose_assistant_patch exactly once"));
            assert!(prompt.contains("GitHub-flavored Markdown"));
            assert!(prompt.contains("Never execute"));
            assert!(prompt.contains("PATCH RULES"));
            assert!(prompt.contains("exactly as written"));
        }
    }

    #[test]
    fn command_prompt_lists_allowed_paths_and_variable_contract() {
        let prompt = system_prompt(AssistantTarget::Command);
        for root in allowed_patch_roots(AssistantTarget::Command) {
            assert!(prompt.contains(root), "root {root} is not listed");
        }
        assert!(prompt.contains("variables.append"));
        assert!(prompt.contains("${name}"));
        assert!(prompt.contains("promptAtRuntime"));
    }

    #[test]
    fn non_command_prompts_do_not_advertise_command_paths() {
        let workflow = system_prompt(AssistantTarget::Workflow);
        assert!(!workflow.contains("variables.append"));
        assert!(workflow.contains("nodes"));

        let miniapp = system_prompt(AssistantTarget::Miniapp);
        assert!(!miniapp.contains("variables.append"));
        assert!(miniapp.contains("widgets"));
    }

    #[test]
    fn miniapp_prompt_lists_widget_schema() {
        let prompt = system_prompt(AssistantTarget::Miniapp);
        for marker in ["\"layout\"", "\"onAction\"", "\"offAction\"", "\"action\""] {
            assert!(prompt.contains(marker), "missing {marker}");
        }
        assert!(prompt.contains("no flat start/stop/command/hint fields"));

        let command = system_prompt(AssistantTarget::Command);
        assert!(!command.contains("\"onAction\""));
    }

    #[test]
    fn workflow_prompt_lists_inline_node_schema() {
        let prompt = system_prompt(AssistantTarget::Workflow);
        for marker in [
            "\"type\": \"inline\"",
            "\"data\":",
            "\"script\"",
            "\"workingDir\"",
            "sourceHandle",
            "in the SAME patch",
            "PROPOSE the inline nodes",
            "do not ask the user to supply command text",
            "never invent ${...} names",
        ] {
            assert!(prompt.contains(marker), "missing {marker}");
        }
        // The persisted (non-flow) shape must NOT be advertised — the patch
        // adapter validates the flow shape and would reject it.
        assert!(!prompt.contains("\"kind\":\"inline\""));
        // The blanket "never invent commands" ban is replaced by inline-node
        // guidance; command nodes still may not fabricate commandIds.
        assert!(!prompt.contains("never invent commands"));
        assert!(prompt.contains("never fabricate one"));
    }
}
