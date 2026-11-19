// Put the device-test API back to its seed data (backend/backend/backend/devicetest.py).
// API_URL is where this machine reaches the test API: http://localhost:8000 by default.
var base = (typeof API_URL !== 'undefined' && API_URL) ? API_URL : 'http://localhost:8000';
var response = http.post(base + '/devicetest/reseed');
if (response.status !== 200) {
  throw new Error('Reseeding the test API at ' + base + ' failed: HTTP ' + response.status + ' ' + response.body);
}
output.seed = json(response.body);
