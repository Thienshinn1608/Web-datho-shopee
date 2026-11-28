import CommerceShell from '@/app/_components/commerce/CommerceShell';
import SubscriptionList from '@/app/_components/commerce/SubscriptionList';

export default function SubscriptionsPage() {
  return <CommerceShell title="Tài khoản đang sử dụng" description="Kiểm tra ngày bắt đầu, ngày kết thúc và chủ động tạo đơn gia hạn khi cần." nextPath="/thue-bao"><SubscriptionList /></CommerceShell>;
}
