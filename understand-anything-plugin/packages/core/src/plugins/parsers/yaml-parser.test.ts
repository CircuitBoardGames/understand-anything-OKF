import { describe, expect, it } from "vitest";
import { YAMLConfigParser } from "./yaml-parser.js";

describe("YAML workflow structure", () => {
  const parser = new YAMLConfigParser();

  it("extracts GitHub jobs and named, identified and unnamed steps with complete ranges", () => {
    const source = `name: CI
on: push
jobs:
  build:
    runs-on: ubuntu-latest
    steps:
      - name: Checkout
        uses: actions/checkout@v4
      - id: install
        run: npm ci
      - run: |
          npm test
          npm run check
  reuse:
    uses: ./.github/workflows/shared.yml
`;
    const result = parser.analyzeFile(".github/workflows/ci.yml", source);
    expect(result.steps).toEqual([
      { name: "jobs.build", lineRange: [4, 13] },
      { name: "jobs.build.steps[1]: Checkout", lineRange: [7, 8] },
      { name: "jobs.build.steps[2]: install", lineRange: [9, 10] },
      { name: "jobs.build.steps[3]: npm test", lineRange: [11, 13] },
      { name: "jobs.reuse", lineRange: [14, 15] },
    ]);
    expect(result.sections).toEqual([
      { name: "name", level: 1, lineRange: [1, 1] },
      { name: "on", level: 1, lineRange: [2, 2] },
      { name: "jobs", level: 1, lineRange: [3, 15] },
    ]);
  });

  it("preserves repeated step names, action names and Windows workflow paths", () => {
    const source = `jobs:
  test:
    steps:
      - uses: actions/checkout@v4
      - name: Test
        run: npm test
      - name: Test
        run: npm run integration
`;
    expect(parser.analyzeFile("C:\\project\\.github\\workflows\\test.yaml", source).steps?.map(step => step.name)).toEqual([
      "jobs.test", "jobs.test.steps[1]: actions/checkout@v4", "jobs.test.steps[2]: Test", "jobs.test.steps[3]: Test",
    ]);
  });

  it("extracts GitLab jobs, default scripts and all script phases without treating globals as jobs", () => {
    const source = `stages: [build, deploy]
default:
  before_script:
    - echo prepare
variables:
  MODE: test
workflow:
  rules:
    - when: always
build:
  stage: build
  before_script:
    - echo start
  script:
    - npm run build
    - |
      echo testing
      npm test
  after_script:
    - echo done
deploy:
  trigger:
    project: group/deploy
.template:
  script:
    - echo template
`;
    expect(parser.analyzeFile(".gitlab-ci.yml", source).steps).toEqual([
      { name: "default.before_script[1]: echo prepare", lineRange: [4, 4] },
      { name: "build", lineRange: [10, 20] },
      { name: "build.before_script[1]: echo start", lineRange: [13, 13] },
      { name: "build.script[1]: npm run build", lineRange: [15, 15] },
      { name: "build.script[2]: echo testing", lineRange: [16, 18] },
      { name: "build.after_script[1]: echo done", lineRange: [20, 20] },
      { name: "deploy", lineRange: [21, 23] },
      { name: ".template", lineRange: [24, 26] },
      { name: ".template.script[1]: echo template", lineRange: [26, 26] },
    ]);
  });

  it("handles GitLab scalar scripts, run steps, document headers and included workflow paths", () => {
    const source = `spec:
  inputs: {}
---
before_script: echo prepare
build:
  script: npm run build
deploy:
  run:
    - name: ship
      script: ./deploy.sh
`;
    expect(parser.analyzeFile(".gitlab/ci/deploy.yaml", source).steps).toEqual([
      { name: "before_script[1]: echo prepare", lineRange: [4, 4] },
      { name: "build", lineRange: [5, 6] },
      { name: "build.script[1]: npm run build", lineRange: [6, 6] },
      { name: "deploy", lineRange: [7, 10] },
      { name: "deploy.run[1]: ship", lineRange: [9, 10] },
    ]);
  });

  it("uses alias occurrence ranges for shared GitLab scripts and nested command lists", () => {
    const source = `.shared: &commands
  - echo prepare
  - [echo build, echo test]
build:
  script: *commands
`;
    expect(parser.analyzeFile(".gitlab-ci.yml", source).steps).toEqual([
      { name: "build", lineRange: [4, 5] },
      { name: "build.script[1]: echo prepare", lineRange: [5, 5] },
      { name: "build.script[2][1]: echo build", lineRange: [5, 5] },
      { name: "build.script[2][2]: echo test", lineRange: [5, 5] },
    ]);
  });

  it("retains GitLab reference tags as source context rather than interpreting references as commands", () => {
    const source = `build:
  script:
    - !reference [.template, script]
`;
    expect(parser.analyzeFile(".gitlab-ci.yml", source).steps).toEqual([
      { name: "build", lineRange: [1, 3] },
      { name: "build.script[1]: !reference", lineRange: [3, 3] },
    ]);
  });

  it("keeps aliased GitHub jobs and steps at their source occurrence", () => {
    const source = `jobs:
  base: &job
    steps:
      - run: npm test
  copy: *job
`;
    expect(parser.analyzeFile(".github/workflows/test.yml", source).steps).toEqual([
      { name: "jobs.base", lineRange: [2, 4] },
      { name: "jobs.base.steps[1]: npm test", lineRange: [4, 4] },
      { name: "jobs.copy", lineRange: [5, 5] },
      { name: "jobs.copy.steps[1]: npm test", lineRange: [5, 5] },
    ]);
  });

  it("keeps ordinary YAML as sections and supports flow mappings and array ranges", () => {
    const result = parser.analyzeFile("config.yaml", "jobs: { script: ordinary }\nsettings: { mode: test }\n");
    expect(result.steps).toBeUndefined();
    expect(result.sections).toEqual([
      { name: "jobs", level: 1, lineRange: [1, 1] },
      { name: "settings", level: 1, lineRange: [2, 2] },
    ]);
    expect(parser.analyzeFile("list.yaml", "- name: alpha\n  port: 80\n- kind: Service\n  port: 443\n").sections).toEqual([
      { name: "alpha", level: 1, lineRange: [1, 2] },
      { name: "Service", level: 1, lineRange: [3, 4] },
    ]);
    expect(parser.analyzeFile("empty.yaml", "").sections).toEqual([]);
  });

  it("reports malformed YAML with its source filename", () => {
    expect(() => parser.analyzeFile("broken.yaml", "invalid: yaml: content: [[["))
      .toThrow(/broken\.yaml:/);
  });

  it("does not invent steps for explicitly empty script fields", () => {
    expect(parser.analyzeFile(".github/workflows/empty.yml", "jobs:\n  test:\n    steps: null\n").steps).toEqual([
      { name: "jobs.test", lineRange: [2, 3] },
    ]);
    expect(parser.analyzeFile(".gitlab-ci.yml", ".template:\n  script: null\n").steps).toEqual([
      { name: ".template", lineRange: [1, 2] },
    ]);
  });

  it("treats top-level jobs named run or script as jobs rather than global script phases", () => {
    expect(parser.analyzeFile(".gitlab-ci.yml", "run:\n  script: npm test\nscript:\n  script: npm run build\n").steps).toEqual([
      { name: "run", lineRange: [1, 2] },
      { name: "run.script[1]: npm test", lineRange: [2, 2] },
      { name: "script", lineRange: [3, 4] },
      { name: "script.script[1]: npm run build", lineRange: [4, 4] },
    ]);
  });
});
