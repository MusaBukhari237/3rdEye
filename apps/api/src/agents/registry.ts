// Pinned ACP registry archives (Antigravity 1.5.2, OpenCode 2.4.4).
export const binaryAdapters = {
  "antigravity": {
    "darwin-aarch64": {
      "archive": "https://dl.google.com/agy-extensions/releases/macos/agy-acp-server-1.5.2-darwin-arm64.zip",
      "cmd": "./agy_acp_server.par",
      "sha256": "123a16d5c40a8ac99e20f01a62b68dd860fd96b1c528dfb8eaa37ca8733d4845"
    },
    "darwin-x86_64": {
      "archive": "https://dl.google.com/agy-extensions/releases/macos/agy-acp-server-1.5.2-darwin-x86_64.zip",
      "cmd": "./agy_acp_server.par",
      "sha256": "92addb5580577b5356d35484d72d1a113d9c5312ad766bcb304983aa8e3fbb06"
    },
    "linux-x86_64": {
      "archive": "https://dl.google.com/agy-extensions/releases/linux/agy-acp-server-1.5.2-linux-x86_64.zip",
      "cmd": "./agy_acp_server.par",
      "args": [
        "--uid="
      ],
      "sha256": "99dd8612450805011619d7b8447ce374c289e00549d8557f36790e1dd6256852"
    },
    "linux-aarch64": {
      "archive": "https://dl.google.com/agy-extensions/releases/linux/agy-acp-server-1.5.2-linux-arm64.zip",
      "cmd": "./agy_acp_server.par",
      "args": [
        "--uid="
      ],
      "sha256": "e729e05ef54ef0763e48900032466b47fa7c9939cde257f93ba49410ab577acb"
    },
    "windows-x86_64": {
      "archive": "https://dl.google.com/agy-extensions/releases/windows/agy-acp-server-1.5.2-windows-x86_64.zip",
      "cmd": "./agy_acp_server.exe",
      "sha256": "5cbadd4f4df698572473d8890fc26ec2dc1724501f06e3a963941daec2bd21d6"
    },
    "windows-aarch64": {
      "archive": "https://dl.google.com/agy-extensions/releases/windows/agy-acp-server-1.5.2-windows-arm64.zip",
      "cmd": "./agy_acp_server.exe",
      "sha256": "8a4b2ea8df2ffefae33309348752e9119d21a6d36090c0eb48631c2e8f5781ab"
    }
  },
  "opencode": {
    "darwin-aarch64": {
      "archive": "https://github.com/anomalyco/opencode/releases/download/v2.4.4/opencode-darwin-arm64.zip",
      "cmd": "./opencode",
      "args": [
        "acp"
      ],
      "sha256": "c625fe4af6a9351b80f11eecb3932a58484bd3c83dd71dfe4428fbe327317b7b"
    },
    "darwin-x86_64": {
      "archive": "https://github.com/anomalyco/opencode/releases/download/v2.4.4/opencode-darwin-x64.zip",
      "cmd": "./opencode",
      "args": [
        "acp"
      ],
      "sha256": "388128cce52ff78f4f28ec72a3d3e99b237c8c474b16bb7e406939d42035644b"
    },
    "linux-aarch64": {
      "archive": "https://github.com/anomalyco/opencode/releases/download/v2.4.4/opencode-linux-arm64.tar.gz",
      "cmd": "./opencode",
      "args": [
        "acp"
      ],
      "sha256": "dabc62db332545a43a8fa176fefd99294527ddf44d882772a6a9b527430a2e9a"
    },
    "linux-x86_64": {
      "archive": "https://github.com/anomalyco/opencode/releases/download/v2.4.4/opencode-linux-x64.tar.gz",
      "cmd": "./opencode",
      "args": [
        "acp"
      ],
      "sha256": "c70a43cb2fbbf9724aaba2c7fa47124f5af434f382083fab01508e08ed51c93c"
    },
    "linux-aarch64-musl": {
      "archive": "https://github.com/anomalyco/opencode/releases/download/v2.4.4/opencode-linux-arm64-musl.tar.gz",
      "cmd": "./opencode",
      "args": [
        "acp"
      ],
      "sha256": "3ef28ed19de51dacf6011cf5af668b73f589f7515a2e647e947abecf28670c3f"
    },
    "linux-x86_64-musl": {
      "archive": "https://github.com/anomalyco/opencode/releases/download/v2.4.4/opencode-linux-x64-musl.tar.gz",
      "cmd": "./opencode",
      "args": [
        "acp"
      ],
      "sha256": "c7c28b97a13c04e6c17580cb1c315ba651d0848fa90038e4513c8727e42b1645"
    },
    "windows-aarch64": {
      "archive": "https://github.com/anomalyco/opencode/releases/download/v2.4.4/opencode-windows-arm64.zip",
      "cmd": "./opencode.exe",
      "args": [
        "acp"
      ],
      "sha256": "49cad4a0b338f173e17f559d6f12bcce121d5615ac331a98eaff5056f8b83dfb"
    },
    "windows-x86_64": {
      "archive": "https://github.com/anomalyco/opencode/releases/download/v2.4.4/opencode-windows-x64.zip",
      "cmd": "./opencode.exe",
      "args": [
        "acp"
      ],
      "sha256": "17b890858f5d13a1adca08bacaf866d15baa63c46cf68ff9309493989a7ffa2d"
    }
  }
};
