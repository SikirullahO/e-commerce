import { useQuery } from "@tanstack/react-query";
import { isUnauthenticated } from "packages/utils/http";
import axiosInstance from "../utils/axiosInstance";

/** The signed-in user, or null for a visitor who is not signed in. */
const fetchUser = async () => {
  try {
    const response = await axiosInstance.get("/api/logged-in-user");
    return response.data.user;
  } catch (error) {
    if (isUnauthenticated(error)) return null;
    throw error;
  }
};

const useUser = () => {
  const {
    data: user,
    isLoading,
    isError,
    refetch,
  } = useQuery({
    queryKey: ["user"],
    queryFn: fetchUser,
    staleTime: 1000 * 60 * 5,
    // Only network or server errors are worth retrying; "not signed in" is an answer.
    retry: 1,
  });

  return { user, isLoading, isError, refetch };
};

export default useUser;
