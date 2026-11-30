// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {Test} from "forge-std/Test.sol";
import {CampaignFactory} from "../contracts/CampaignFactory.sol";
import {ICampaign} from "../contracts/interfaces/ICampaign.sol";

contract GasScalingTest is Test {
    uint96 internal constant DEPOSIT = 0.01 ether;
    uint64 internal constant FUNDING_PERIOD = 7 days;
    uint32 internal constant WINDOW = 5 days;

    function _fundedCampaign(
        CampaignFactory factory,
        address creator,
        uint256 donorCount
    ) internal returns (ICampaign campaign) {
        uint96 goal = uint96(donorCount * 1 ether);
        uint96[] memory amounts = new uint96[](1);
        amounts[0] = goal;
        vm.deal(creator, DEPOSIT);
        vm.prank(creator);
        factory.createCampaign{value: DEPOSIT}(
            "Gas scaling",
            "r2://uri",
            goal,
            uint64(block.timestamp + FUNDING_PERIOD),
            amounts,
            WINDOW
        );
        campaign = ICampaign(factory.campaignAt(factory.campaignCount() - 1));
        for (uint256 i = 0; i < donorCount; ++i) {
            address donor = makeAddr(string.concat("gas-donor-", vm.toString(i)));
            vm.deal(donor, 1 ether);
            vm.prank(donor);
            campaign.contribute{value: 1 ether}();
        }
        vm.warp(block.timestamp + FUNDING_PERIOD);
        campaign.finalizeOutcome();
        vm.prank(creator);
        campaign.deliver(0, keccak256("evidence"));
        vm.warp(block.timestamp + WINDOW + 1);
    }

    function test_ReleaseGasDoesNotScaleWithDonorCount() public {
        vm.warp(1_800_000_000);
        CampaignFactory factory = new CampaignFactory(DEPOSIT);
        address creator = makeAddr("creator");
        ICampaign singleDonor = _fundedCampaign(factory, creator, 1);
        ICampaign manyDonors = _fundedCampaign(factory, creator, 500);

        uint256 singleBefore = gasleft();
        singleDonor.release(0);
        uint256 singleUsed = singleBefore - gasleft();

        uint256 manyBefore = gasleft();
        manyDonors.release(0);
        uint256 manyUsed = manyBefore - gasleft();

        assertLe(manyUsed, singleUsed + 1_000, "release must not iterate over donors");
        assertEq(uint8(singleDonor.status()), uint8(ICampaign.Status.Completed));
        assertEq(uint8(manyDonors.status()), uint8(ICampaign.Status.Completed));
    }
}
