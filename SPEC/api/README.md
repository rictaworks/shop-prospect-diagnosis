# API specifications

[openapi.yaml](openapi.yaml) describes in OpenAPI 3.1 the app Worker endpoints that answer JSON: method, path, parameters, request body, status codes, response fields, session cookie authentication and same-origin check.

The endpoints are used by the app's own pages. There is no public token-based API. The admin Worker has no JSON endpoint. Pages and form posts that answer HTML or redirects are listed in [README.md](../../README.md), not here. The test `test/conventions/openapi.test.ts` fails when a JSON endpoint in the code is missing from openapi.yaml, or openapi.yaml names one that does not exist.
