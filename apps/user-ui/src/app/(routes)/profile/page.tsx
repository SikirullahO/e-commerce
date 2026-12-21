"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import React, { Suspense, useEffect } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Bell,
  CheckCircle2,
  Clock,
  Heart,
  KeyRound,
  Loader2,
  LogOut,
  MapPin,
  Monitor,
  Package,
  Sparkles,
  ShoppingCart,
  Store,
  Tag,
  Truck,
  User,
} from "lucide-react";
import { fetchOrderCounts, logout } from "apps/user-ui/src/api/commerce";
import useUser from "apps/user-ui/src/hooks/useUser";
import useHydrated from "apps/user-ui/src/hooks/useHydrated";
import { formatDate } from "apps/user-ui/src/utils/dates";
import AddressesPanel from "apps/user-ui/src/shared/modules/profile/addresses-panel";
import OrdersPanel from "apps/user-ui/src/shared/modules/profile/orders-panel";
import PasswordPanel from "apps/user-ui/src/shared/modules/profile/password-panel";
import DevicesPanel from "apps/user-ui/src/shared/modules/profile/devices-panel";
import NotificationsPanel from "apps/user-ui/src/shared/modules/profile/notifications-panel";
import PersonalizationPanel from "apps/user-ui/src/shared/modules/profile/personalization-panel";
import AssistantMemoryPanel from "apps/user-ui/src/shared/modules/profile/assistant-memory-panel";

const TABS = [
  { key: "profile", label: "Profile", icon: User },
  { key: "orders", label: "My orders", icon: Package },
  { key: "notifications", label: "Notifications", icon: Bell },
  { key: "addresses", label: "Shipping addresses", icon: MapPin },
  { key: "personalization", label: "Personalisation", icon: Sparkles },
  { key: "password", label: "Change password", icon: KeyRound },
  { key: "devices", label: "Signed-in devices", icon: Monitor },
] as const;

type TabKey = (typeof TABS)[number]["key"];

const SHORTCUTS = [
  { href: "/wishlist", label: "Wishlist", hint: "Products you saved for later", icon: Heart },
  { href: "/cart", label: "Cart", hint: "Review and check out", icon: ShoppingCart },
  { href: "/offers", label: "Offers", hint: "Limited-time deals", icon: Tag },
  { href: "/shops", label: "Shops", hint: "Browse sellers", icon: Store },
];

interface ProfileUser {
  name: string;
  email: string;
  avatarUrl: string | null;
  createdAt: string;
}

const StatCard = ({
  label,
  value,
  icon: Icon,
}: {
  label: string;
  value: number | undefined;
  icon: typeof Clock;
}) => (
  <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-5 flex items-center justify-between">
    <div>
      <dt className="text-sm text-gray-500">{label}</dt>
      <dd className="mt-1 text-2xl font-semibold">
        {value === undefined ? <span className="text-gray-300">–</span> : value}
      </dd>
    </div>
    <Icon size={28} className="text-brand" aria-hidden="true" />
  </div>
);

const ProfileDetails = ({ user }: { user: ProfileUser }) => (
  <section aria-labelledby="profile-heading">
    <h2 id="profile-heading" className="text-lg font-semibold mb-4">
      Profile
    </h2>
    <div className="flex items-center gap-4">
      {user.avatarUrl ? (
        <img src={user.avatarUrl} alt="" className="h-16 w-16 rounded-full object-cover" />
      ) : (
        <span
          aria-hidden="true"
          className="flex h-16 w-16 items-center justify-center rounded-full bg-brand text-2xl font-semibold text-white"
        >
          {user.name.trim().charAt(0).toUpperCase()}
        </span>
      )}
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
        <dt className="text-gray-500">Name</dt>
        <dd className="font-medium">{user.name}</dd>
        <dt className="text-gray-500">Email</dt>
        <dd className="font-medium break-all">{user.email}</dd>
        <dt className="text-gray-500">Joined</dt>
        <dd className="font-medium">{formatDate(user.createdAt)}</dd>
      </dl>
    </div>
  </section>
);

const Profile = () => {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const queryClient = useQueryClient();
  const hydrated = useHydrated();
  const { user, isLoading: userLoading, isError: userError } = useUser();

  const requested = searchParams.get("tab");
  const tab: TabKey = TABS.some((t) => t.key === requested) ? (requested as TabKey) : "profile";

  const signOut = useMutation({
    mutationFn: logout,
    onSuccess: () => {
      // Reset, not clear: the header stays on screen and must stop showing the account.
      void queryClient.resetQueries();
      router.replace("/");
    },
  });
  const signingOut = signOut.isPending || signOut.isSuccess;

  // Not signed in: to the sign-in page. Not while signing out, which goes home instead.
  useEffect(() => {
    if (!signingOut && !userLoading && !userError && !user) router.replace("/login");
  }, [signingOut, user, userLoading, userError, router]);

  const counts = useQuery({
    queryKey: ["order-counts"],
    queryFn: fetchOrderCounts,
    enabled: Boolean(user),
  });

  if (!hydrated || userLoading || !user) {
    return (
      <div className="min-h-[60vh] flex items-center justify-center">
        {userError ? (
          <p role="alert" className="text-red-600">
            We could not load your account. Please refresh the page.
          </p>
        ) : (
          <Loader2 className="animate-spin" aria-label="Loading your account" />
        )}
      </div>
    );
  }

  const firstName = String(user.name ?? "").split(" ")[0];
  const countValues = hydrated ? counts.data : undefined;

  return (
    <div className="w-full bg-[#f5f5f5]">
      <div className="md:w-[80%] w-[95%] mx-auto py-10">
        <h1 className="text-center font-Poppins text-2xl md:text-3xl font-semibold">
          Welcome back, <span className="text-brand">{firstName}</span>
        </h1>

        <dl className="mt-8 grid gap-4 sm:grid-cols-3">
          <StatCard label="Total orders" value={countValues?.total} icon={Clock} />
          <StatCard label="In progress" value={countValues?.inProgress} icon={Truck} />
          <StatCard label="Completed" value={countValues?.completed} icon={CheckCircle2} />
        </dl>
        {counts.isError && (
          <p role="alert" className="mt-2 text-sm text-red-600">
            Your order counts could not be loaded.
          </p>
        )}

        <div className="mt-8 grid gap-5 lg:grid-cols-[220px_1fr_260px]">
          <nav aria-label="Account" className="bg-white rounded-xl border border-gray-100 shadow-sm p-3 h-max">
            <ul className="space-y-1">
              {TABS.map(({ key, label, icon: Icon }) => (
                <li key={key}>
                  <Link
                    href={key === "profile" ? pathname : `${pathname}?tab=${key}`}
                    scroll={false}
                    aria-current={tab === key ? "page" : undefined}
                    className={`flex items-center gap-2 rounded-lg px-3 py-2 text-sm ${
                      tab === key
                        ? "bg-brand/10 font-semibold text-brand"
                        : "text-gray-700 hover:bg-gray-50"
                    }`}
                  >
                    <Icon size={16} aria-hidden="true" />
                    {label}
                  </Link>
                </li>
              ))}
              <li>
                <button
                  type="button"
                  disabled={signOut.isPending}
                  onClick={() => signOut.mutate()}
                  className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-red-600 hover:bg-red-50 disabled:opacity-60"
                >
                  <LogOut size={16} aria-hidden="true" />
                  {signOut.isPending ? "Signing out…" : "Log out"}
                </button>
              </li>
            </ul>
            {signOut.isError && (
              <p role="alert" className="mt-2 px-3 text-xs text-red-600">
                We could not sign you out. Please try again.
              </p>
            )}
          </nav>

          <div className="bg-white rounded-xl border border-gray-100 shadow-sm p-5 min-w-0">
            {tab === "profile" && <ProfileDetails user={user as ProfileUser} />}
            {tab === "orders" && <OrdersPanel />}
            {tab === "notifications" && <NotificationsPanel />}
            {tab === "addresses" && <AddressesPanel />}
            {tab === "personalization" && (
              <div className="space-y-6">
                <PersonalizationPanel />
                <AssistantMemoryPanel />
              </div>
            )}
            {tab === "password" && <PasswordPanel />}
            {tab === "devices" && <DevicesPanel />}
          </div>

          <aside aria-label="Shortcuts">
            <ul className="space-y-3">
              {SHORTCUTS.map(({ href, label, hint, icon: Icon }) => (
                <li key={href}>
                  <Link
                    href={href}
                    className="flex items-start gap-3 bg-white rounded-xl border border-gray-100 shadow-sm p-4 hover:border-brand/40"
                  >
                    <Icon size={20} className="mt-0.5 text-brand" aria-hidden="true" />
                    <span>
                      <span className="block text-sm font-semibold">{label}</span>
                      <span className="block text-xs text-gray-500">{hint}</span>
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </aside>
        </div>
      </div>
    </div>
  );
};

const ProfilePage = () => (
  <Suspense
    fallback={
      <div className="min-h-[60vh] flex items-center justify-center">
        <Loader2 className="animate-spin" aria-label="Loading your account" />
      </div>
    }
  >
    <Profile />
  </Suspense>
);

export default ProfilePage;
