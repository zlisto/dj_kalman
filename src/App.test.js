import { render, screen, waitFor } from '@testing-library/react';
import App from './App';

beforeEach(() => {
  global.fetch = jest.fn(() =>
    Promise.resolve({
      json: () => Promise.resolve({ ok: true, hasKey: false }),
    }),
  );
});

test('renders DJ Kalman', async () => {
  render(<App />);
  expect(screen.getByRole('heading', { name: /dj kalman/i })).toBeInTheDocument();
  await waitFor(() => {
    expect(screen.getByText(/API key not detected/i)).toBeInTheDocument();
  });
});
