export const TOOLS = [
  {
    "name": "get_my_active_task",
    "description": "Retrieve this authenticated worker's active handoff, if any.",
    "inputSchema": {
      "type": "object",
      "properties": {},
      "additionalProperties": false
    }
  },
  {
    "name": "claim_next_task",
    "description": "Atomically claim one approved task assigned to this worker's department. Pending approval tasks are never returned.",
    "inputSchema": {
      "type": "object",
      "properties": {},
      "additionalProperties": false
    }
  },
  {
    "name": "acknowledge_task",
    "description": "Acknowledge a task already claimed by this worker.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "idempotency_key": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256,
          "description": "Stable task idempotency key returned by the broker."
        },
        "message": {
          "type": "string",
          "maxLength": 2000
        }
      },
      "required": [
        "idempotency_key"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "report_progress",
    "description": "Record progress for this worker's acknowledged task.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "idempotency_key": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256,
          "description": "Stable task idempotency key returned by the broker."
        },
        "progress_percent": {
          "type": "integer",
          "minimum": 0,
          "maximum": 100
        },
        "message": {
          "type": "string",
          "minLength": 1,
          "maxLength": 2000
        }
      },
      "required": [
        "idempotency_key",
        "progress_percent",
        "message"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "complete_task",
    "description": "Complete an approved, acknowledged task with evidence and output location. This records completion only; it does not publish or execute external actions.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "idempotency_key": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256,
          "description": "Stable task idempotency key returned by the broker."
        },
        "completion_evidence": {
          "type": "array",
          "minItems": 1,
          "maxItems": 10,
          "items": {
            "type": "object",
            "properties": {
              "evidence_type": {
                "type": "string",
                "minLength": 1
              },
              "uri": {
                "type": "string",
                "minLength": 1
              },
              "sha256": {
                "type": "string",
                "pattern": "^[0-9a-f]{64}$"
              }
            },
            "required": [
              "evidence_type",
              "uri",
              "sha256"
            ],
            "additionalProperties": false
          }
        },
        "output_location": {
          "type": "string",
          "minLength": 1
        }
      },
      "required": [
        "idempotency_key",
        "completion_evidence",
        "output_location"
      ],
      "additionalProperties": false
    }
  },
  {
    "name": "report_task_error",
    "description": "Report a blocked or failed task; no automatic retry is initiated.",
    "inputSchema": {
      "type": "object",
      "properties": {
        "idempotency_key": {
          "type": "string",
          "minLength": 1,
          "maxLength": 256,
          "description": "Stable task idempotency key returned by the broker."
        },
        "code": {
          "type": "string",
          "minLength": 1,
          "maxLength": 128
        },
        "message": {
          "type": "string",
          "minLength": 1,
          "maxLength": 2000
        },
        "retryable": {
          "type": "boolean"
        },
        "blocked": {
          "type": "boolean"
        }
      },
      "required": [
        "idempotency_key",
        "code",
        "message"
      ],
      "additionalProperties": false
    }
  }
];

