import { RequireAccount } from '../../application/RequireAccount';
import { ClosetsScreen } from '../../features/closets';

export default function ClosetsRoute() {
  return (
    <RequireAccount area="closets">
      <ClosetsScreen />
    </RequireAccount>
  );
}
