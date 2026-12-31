import {
  resilienceTests, outputTests, commentTests, kotlinGrammarTests, javaRootsTests,
  composerTests, tsconfigFailureTests, rustWarningTests, parserInitializationTests, loaderFailureTests,
} from './import-map-scenarios.mjs';

resilienceTests();
outputTests();
commentTests();
kotlinGrammarTests();
javaRootsTests();
composerTests();
tsconfigFailureTests();
rustWarningTests();
parserInitializationTests();
loaderFailureTests();
